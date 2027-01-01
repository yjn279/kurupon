-- 機械は、機械の色のほかに、カプセルの色と屋根の形を持つ。色は任意の6桁の色、形は4つの名前
alter table public.sets add column capsule_color text, add column shape text;

-- 列を足す時点で今あるセットは、カプセルが機械の色、形は box
update public.sets set capsule_color = color, shape = 'box';

alter table public.sets
  alter column capsule_color set not null,
  alter column shape set not null,
  add check (capsule_color ~ '^#[0-9a-fA-F]{6}$'),
  add check (shape in ('box', 'dome', 'gable', 'ears'));

drop function public.valid_set_label(text, text);
create function public.valid_set_label(name text, color text, capsule_color text, shape text) returns boolean
language sql immutable
return coalesce(
  char_length(name) between 1 and 20
    and color ~ '^#[0-9a-fA-F]{6}$'
    and capsule_color ~ '^#[0-9a-fA-F]{6}$'
    and shape in ('box', 'dome', 'gable', 'ears'),
  false
);

-- カプセルの色は、機械の色とは別
create or replace function public.capsule_json(capsule_id uuid) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'id', c.id,
    'machineId', s.id,
    'machineName', s.name,
    'color', s.capsule_color,
    'createdAt', c.created_at
  )
  from public.capsules c
  join public.items i on i.id = c.item_id
  join public.sets s on s.id = i.set_id
  where c.id = capsule_id
$$;

create or replace function public.list_machines() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'color', s.color,
      'capsuleColor', s.capsule_color,
      'shape', s.shape,
      'theme', case when s.creator_id = auth.uid() then s.theme end,
      'official', s.creator_id is null,
      'mine', s.creator_id is not distinct from auth.uid(),
      'status', s.status,
      'note', case when s.creator_id = auth.uid() then s.note end,
      'makesLeft', case when s.creator_id = auth.uid() then public.makes_left(s.id) end,
      'items', (
        select coalesce(jsonb_agg(public.item_json(i.id, auth.uid()) order by i.secret, i.position), '[]')
        from public.items i where i.set_id = s.id
      )
    )
    order by s.created_at desc, s.id
  ), '[]')
  from public.sets s
  where s.creator_id = auth.uid()
    or (s.status = 'live' and not exists (
      select from public.blocks b where b.user_id = auth.uid() and b.creator_id = s.creator_id
    ))
    or exists (
      select from public.capsules c
      join public.items i on i.id = c.item_id
      where i.set_id = s.id and c.owner_id = auth.uid()
    )
$$;

drop function public.start_set(uuid, text, text);
create function public.start_set(id uuid, name text, color text, capsule_color text, shape text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  creator uuid;
  cost int;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  select s.creator_id into creator from public.sets s where s.id = start_set.id;
  if found then
    if creator is distinct from uid then
      raise exception 'invalid_set';
    end if;
    return;
  end if;
  -- 退会した後も、ログインの鍵は期限まで通る
  if not exists (select from auth.users u where u.id = uid) then
    raise exception 'sign_in_required';
  end if;

  if not public.valid_set_label(name, color, capsule_color, shape) then
    raise exception 'invalid_set';
  end if;
  cost := public.next_set_coins(uid);
  -- 返金で残高がマイナスでも、無料の1台目は作れる
  if cost > 0 and public.coin_balance(uid) < cost then
    raise exception 'not_enough_coins';
  end if;
  insert into public.sets (id, creator_id, name, color, capsule_color, shape, paid_coins)
  values (
    start_set.id, uid, start_set.name, start_set.color, start_set.capsule_color, start_set.shape, cost
  );
end
$$;

-- 受け取るのは名前、機械の色、カプセルの色、形、品の順番、品名、シークレットだけ。
-- 並べていない品は、並べた品の後ろに残る
create or replace function public.save_set(machine_id uuid, draft jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_editable_set(auth.uid(), machine_id);

  if not public.valid_set_label(draft ->> 'name', draft ->> 'color', draft ->> 'capsuleColor', draft ->> 'shape')
    or jsonb_typeof(draft -> 'items') is distinct from 'array'
  then
    raise exception 'invalid_set';
  end if;
  if exists (
    select from jsonb_array_elements(draft -> 'items') e
    where coalesce(char_length(e ->> 'name'), 0) not between 1 and 20
      or jsonb_typeof(e -> 'secret') is distinct from 'boolean'
      or not exists (
        select from public.items i where i.set_id = machine_id and i.id::text = e ->> 'id'
      )
  ) or (
    select count(*) <> count(distinct e ->> 'id') from jsonb_array_elements(draft -> 'items') e
  ) then
    raise exception 'invalid_set';
  end if;

  update public.sets s
  set name = draft ->> 'name', color = draft ->> 'color',
    capsule_color = draft ->> 'capsuleColor', shape = draft ->> 'shape'
  where s.id = machine_id;
  update public.items i set name = e ->> 'name', secret = (e ->> 'secret')::boolean
  from jsonb_array_elements(draft -> 'items') e
  where i.set_id = machine_id and i.id::text = e ->> 'id';
  update public.items i set position = o.position
  from (
    select x.id, row_number() over (order by t.n nulls last, x.position) as position
    from public.items x
    left join jsonb_array_elements(draft -> 'items') with ordinality as t (e, n) on x.id::text = t.e ->> 'id'
    where x.set_id = machine_id
  ) o
  where i.id = o.id;
end
$$;

grant execute on function
  public.start_set(uuid, text, text, text, text)
to authenticated;
