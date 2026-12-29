-- アプリができるのは、明示して許可した関数を呼ぶことだけ
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

create table public.sets (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid references auth.users on delete set null,
  name text not null check (char_length(name) between 1 and 20),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  status text not null default 'pending' check (status in ('pending', 'live', 'returned', 'closed')),
  note text,
  created_at timestamptz not null default now()
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.sets on delete cascade,
  position int not null,
  name text not null check (char_length(name) between 1 and 20),
  shape text not null check (shape in ('badge', 'keychain', 'model')),
  photo_path text,
  model text check (model ~ '^[a-z0-9-]+$'),
  secret boolean not null default false,
  unique (set_id, position),
  check (
    case when shape = 'model'
      then model is not null and photo_path is null
      else photo_path is not null and model is null
    end
  )
);

create table public.capsules (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items,
  owner_id uuid references auth.users on delete set null,
  pulled_by uuid references auth.users on delete set null,
  free_on date,
  creator_yen int not null default 0 check (creator_yen in (0, 40)),
  created_at timestamptz not null default now(),
  opened_at timestamptz
);
-- 無料は1人1日1回
create unique index on public.capsules (pulled_by, free_on) where free_on is not null;
create index on public.capsules (pulled_by);
create index on public.capsules (owner_id);
create index on public.capsules (item_id);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users on delete set null,
  coins int not null check (coins in (1, 10)),
  created_at timestamptz not null default now(),
  transaction_id text unique,
  paid_at timestamptz,
  refunded_at timestamptz,
  sandbox boolean not null default false
);
create index on public.purchases (user_id);

create table public.reports (
  set_id uuid not null references public.sets on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (set_id, user_id)
);

create table public.blocks (
  user_id uuid not null references auth.users on delete cascade,
  creator_id uuid not null references auth.users on delete cascade,
  primary key (user_id, creator_id)
);

-- 審査の後で差し替えられないように、置くことだけを許す
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', true, 2097152, '{image/jpeg}');

create policy photos_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'photos'
  and (storage.foldername(name))[1] = auth.uid()::text
  and not (auth.jwt() ->> 'is_anonymous')::boolean
);

create function public.jst_date(at timestamptz) returns date
language sql immutable
return (at at time zone 'Asia/Tokyo')::date;

create function public.coin_balance(uid uuid) returns int
language sql stable
return (
  (select coalesce(sum(coins), 0) from public.purchases
    where user_id = uid and paid_at is not null and refunded_at is null)
  - (select count(*) from public.capsules where pulled_by = uid and free_on is null)
  - greatest((select count(*) from public.sets where creator_id = uid) - 1, 0)
)::int;

-- 月の枠には、支払い済みと、始めて24時間以内の未払いを数える
create function public.coin_yen_left(uid uuid) returns int
language sql stable
return (
  select greatest(10000 - 100 * coalesce(sum(coins), 0), 0)::int from public.purchases
  where user_id = uid
    and date_trunc('month', public.jst_date(created_at)::timestamp)
      = date_trunc('month', public.jst_date(now())::timestamp)
    and (paid_at is not null or created_at > now() - interval '24 hours')
);

-- 表示と抽選は、この割合だけを使う
create function public.item_rates(set_id uuid) returns table (item_id uuid, rate numeric)
language sql stable
as $$
  select i.id,
    case when i.secret then 0.03
      else (1 - 0.03 * count(*) filter (where i.secret) over ())
        / count(*) filter (where not i.secret) over ()
    end
  from public.items i
  where i.set_id = item_rates.set_id
$$;

create function public.draw_item(set_id uuid) returns uuid
language sql volatile
as $$
  with dice as materialized (select random()::numeric as value),
  ranges as (
    select r.item_id, sum(r.rate) over (order by r.item_id) as upper
    from public.item_rates(draw_item.set_id) r
  )
  select ranges.item_id from ranges, dice
  where ranges.upper > dice.value
  order by ranges.upper
  limit 1
$$;

-- 持っていないシークレットは、作った本人のほかには名前と写真を返さない
create function public.item_json(item_id uuid, viewer uuid) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'id', i.id,
    'machineId', s.id,
    'machineName', s.name,
    'shape', i.shape,
    'name', case when v.visible then i.name end,
    'photoPath', case when v.visible then i.photo_path end,
    'model', i.model,
    'secret', i.secret,
    'rate', r.rate::float8,
    'owned', h.owned,
    'offered', 0
  )
  from public.items i
  join public.sets s on s.id = i.set_id
  join public.item_rates(s.id) r on r.item_id = i.id
  cross join lateral (
    select count(*) as owned from public.capsules c
    where c.item_id = i.id and c.owner_id = viewer and c.opened_at is not null
  ) h
  cross join lateral (
    select not i.secret or h.owned > 0 or s.creator_id is not distinct from viewer as visible
  ) v
  where i.id = item_json.item_id
$$;

create function public.capsule_json(capsule_id uuid) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'id', c.id,
    'machineId', s.id,
    'machineName', s.name,
    'color', s.color,
    'createdAt', c.created_at
  )
  from public.capsules c
  join public.items i on i.id = c.item_id
  join public.sets s on s.id = i.set_id
  where c.id = capsule_id
$$;

create function public.my_state() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'anonymous', (auth.jwt() ->> 'is_anonymous')::boolean,
    'coins', public.coin_balance(auth.uid()),
    'freeRoll', not exists (
      select from public.capsules
      where pulled_by = auth.uid() and free_on = public.jst_date(now())
    ),
    'coinYenLeft', public.coin_yen_left(auth.uid()),
    'nextSetCoins', case when exists (select from public.sets where creator_id = auth.uid()) then 1 else 0 end,
    'earnedYen', e.yen,
    'payableYen', e.yen
  )
  from (
    select coalesce(sum(c.creator_yen), 0) as yen
    from public.capsules c
    join public.items i on i.id = c.item_id
    join public.sets s on s.id = i.set_id
    where s.creator_id = auth.uid()
  ) e
$$;

create function public.list_machines() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'color', s.color,
      -- 立体の名前を持つ品は運営の機械だけ。退会者の機械は creator_id が空でも運営ではない
      'official', exists (select from public.items i where i.set_id = s.id and i.shape = 'model'),
      'mine', s.creator_id is not distinct from auth.uid(),
      'status', s.status,
      'note', case when s.creator_id = auth.uid() then s.note end,
      'items', (
        select jsonb_agg(public.item_json(i.id, auth.uid()) order by i.secret, i.position)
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

-- コインを使う関数は利用者ごとに順番に実行し、残高の確認と消費の間に割り込ませない
create function public.roll(machine_id uuid, pay text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := public.jst_date(now());
  creator uuid;
  yen int := 0;
  capsule uuid;
begin
  if pay is distinct from 'free' and pay is distinct from 'coin' then
    raise exception 'invalid_pay';
  end if;
  if pay = 'coin' and (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  select s.creator_id into creator from public.sets s
  where s.id = machine_id and s.status = 'live'
  for share;
  if not found then
    raise exception 'machine_unavailable';
  end if;

  if pay = 'free' then
    if exists (select from public.capsules where pulled_by = uid and free_on = today) then
      raise exception 'free_roll_used';
    end if;
  else
    if public.coin_balance(uid) < 1 then
      raise exception 'not_enough_coins';
    end if;
    -- Sandbox の購入は実際のお金ではないので、収益を出さない
    if creator is not null and not exists (
      select from public.purchases where user_id = uid and sandbox and paid_at is not null
    ) then
      yen := 40;
    end if;
  end if;

  insert into public.capsules (item_id, owner_id, pulled_by, free_on, creator_yen)
  values (public.draw_item(machine_id), uid, uid, case when pay = 'free' then today end, yen)
  returning id into capsule;
  return public.capsule_json(capsule);
end
$$;

create function public.list_capsules() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(public.capsule_json(id) order by created_at desc, id), '[]')
  from public.capsules
  where owner_id = auth.uid() and opened_at is null
$$;

create function public.open_capsule(capsule_id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  item uuid;
begin
  update public.capsules set opened_at = coalesce(opened_at, now())
  where id = capsule_id and owner_id = auth.uid()
  returning item_id into item;
  if not found then
    raise exception 'not_owned';
  end if;
  return public.item_json(item, auth.uid());
end
$$;

create function public.submit_set(draft jsonb, machine_id uuid default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  target uuid := machine_id;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  if target is not null then
    perform from public.sets s
    where s.id = target and s.creator_id = uid and s.status = 'returned'
    for update;
    if not found or exists (
      select from public.capsules c join public.items i on i.id = c.item_id where i.set_id = target
    ) then
      raise exception 'invalid_set';
    end if;
  end if;

  if jsonb_typeof(draft -> 'items') is distinct from 'array'
    or coalesce(char_length(draft ->> 'name'), 0) not between 1 and 20
    or coalesce(draft ->> 'color', '') !~ '^#[0-9a-fA-F]{6}$'
  then
    raise exception 'invalid_set';
  end if;

  if exists (
    select from jsonb_array_elements(draft -> 'items') e
    where coalesce(char_length(e ->> 'name'), 0) not between 1 and 20
      or coalesce(e ->> 'shape', '') not in ('badge', 'keychain')
      or jsonb_typeof(e -> 'secret') is distinct from 'boolean'
      or not exists (
        select from storage.objects o
        where o.bucket_id = 'photos' and o.name = e ->> 'photoPath'
          and (storage.foldername(o.name))[1] = uid::text
      )
  ) then
    raise exception 'invalid_set';
  end if;

  if not (
    select count(*) filter (where not (e ->> 'secret')::boolean) between 4 and 8
      and count(*) filter (where (e ->> 'secret')::boolean) <= 2
    from jsonb_array_elements(draft -> 'items') e
  ) then
    raise exception 'invalid_set';
  end if;

  if target is null then
    if exists (select from public.sets where creator_id = uid) and public.coin_balance(uid) < 1 then
      raise exception 'not_enough_coins';
    end if;
    insert into public.sets (creator_id, name, color)
    values (uid, draft ->> 'name', draft ->> 'color')
    returning id into target;
  else
    update public.sets
    set name = draft ->> 'name', color = draft ->> 'color', status = 'pending', note = null
    where id = target;
    delete from public.items where set_id = target;
  end if;

  insert into public.items (set_id, position, name, shape, photo_path, secret)
  select target, n, e ->> 'name', e ->> 'shape', e ->> 'photoPath', (e ->> 'secret')::boolean
  from jsonb_array_elements(draft -> 'items') with ordinality as t (e, n);
end
$$;

-- 通報とブロックができるのは、並んだことのある他人の機械
create function public.other_creator(machine_id uuid) returns uuid
language plpgsql stable
as $$
declare
  creator uuid;
begin
  select s.creator_id into creator from public.sets s
  where s.id = machine_id and s.status in ('live', 'closed') and s.creator_id <> auth.uid();
  if not found then
    raise exception 'machine_unavailable';
  end if;
  return creator;
end
$$;

create function public.report_machine(machine_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.other_creator(machine_id);
  insert into public.reports (set_id, user_id) values (machine_id, auth.uid())
  on conflict do nothing;
end
$$;

create function public.block_creator(machine_id uuid) returns void
language sql security definer set search_path = ''
as $$
  insert into public.blocks (user_id, creator_id)
  values (auth.uid(), public.other_creator(machine_id))
  on conflict do nothing
$$;

grant execute on function
  public.my_state(),
  public.list_machines(),
  public.roll(uuid, text),
  public.list_capsules(),
  public.open_capsule(uuid),
  public.submit_set(jsonb, uuid),
  public.report_machine(uuid),
  public.block_creator(uuid)
to authenticated;
