-- テーマから1台分の題材を決める。サーバーだけが呼べる。
-- 決めている間は、言葉からの作成と同じく makes の行で1回分を押さえる。
-- 題材が決まれば行を消して回数を減らさず、失敗は drop_make で終える

-- 題材決めが済んだセットのテーマと、席ごとの題材 [{"words": 言葉, "secret": 真偽}]
alter table public.sets
  add column theme text check (char_length(theme) between 1 and 60),
  add column slots jsonb,
  add check ((theme is null) = (slots is null));

-- null なら AI を呼んで決める。決まったセットには、引数を読まずに保存した題材を返す。
-- 答えが返って決まらなかった回の番号なら {"error": エラー名} を返し、送り直しを2回に数えない。
-- 残りの回数が1台分の最大（10回）に足りなければ make_limit。作っている途中の回があれば make_running。standard と secret は個数の指定で、省くと AI が決める
create function public.begin_plan(
  id uuid, user_id uuid, machine_id uuid, theme text, standard int default null, secret int default null
) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  saved jsonb;
  answered text;
begin
  -- 行を押さえて、同じセットの呼び出しを順番に確かめる
  select s.slots into saved from public.sets s
  where s.id = machine_id and s.creator_id = user_id
  for update;
  if saved is not null then
    return saved;
  end if;

  perform public.lock_editable_set(user_id, machine_id);
  select m.error into answered from public.makes m
  where m.id = begin_plan.id and m.set_id = machine_id and m.done_at is not null;
  if found then
    return jsonb_build_object('error', answered);
  end if;
  if exists (select from public.items i where i.set_id = machine_id)
    or coalesce(char_length(begin_plan.theme), 0) not between 1 and 60
    or begin_plan.standard not between 5 and 8
    or begin_plan.secret not between 0 and 2
  then
    raise exception 'invalid_set';
  end if;
  if exists (
    select from public.makes m where m.set_id = machine_id and public.make_running(m.created_at, m.done_at)
  ) then
    raise exception 'make_running';
  end if;
  if public.makes_left(machine_id) < 10 then
    raise exception 'make_limit';
  end if;
  -- 同じ番号の行が残っていれば、途中で止まった回。始めからやり直す
  delete from public.makes m where m.id = begin_plan.id and m.set_id = machine_id;
  insert into public.makes (id, set_id) values (begin_plan.id, machine_id);
  return null;
end
$$;

create function public.finish_plan(make_id uuid, theme text, slots jsonb) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  machine uuid;
  creator uuid;
begin
  delete from public.makes m
  where m.id = make_id and public.make_running(m.created_at, m.done_at)
  returning m.set_id into machine;
  if not found then
    raise exception 'make_failed';
  end if;
  select s.creator_id into creator from public.sets s where s.id = machine;
  perform public.lock_editable_set(creator, machine);
  update public.sets s set theme = finish_plan.theme, slots = finish_plan.slots where s.id = machine;
  return slots;
end
$$;

-- 設計図を保存するのはこの関数だけ。item_id があればその品を作り直し、無ければ品を足す。
-- secret は足す品にだけ使い、作り直す品のシークレットは変えない
drop function public.finish_make(uuid, text, text, jsonb, uuid);
create function public.finish_make(
  make_id uuid, name text, words text, recipe jsonb, item_id uuid default null, secret boolean default false
) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  machine uuid;
  creator uuid;
  item uuid;
begin
  update public.makes m set done_at = now()
  where m.id = make_id and public.make_running(m.created_at, m.done_at)
  returning m.set_id into machine;
  if not found then
    raise exception 'make_failed';
  end if;
  select s.creator_id into creator from public.sets s where s.id = machine;
  perform public.lock_editable_set(creator, machine);

  if item_id is null then
    insert into public.items (set_id, position, name, words, recipe, secret)
    select machine, coalesce(max(i.position), 0) + 1,
      finish_make.name, finish_make.words, finish_make.recipe, finish_make.secret
    from public.items i where i.set_id = machine
    returning id into item;
  else
    update public.items i
    set name = finish_make.name, words = finish_make.words, recipe = finish_make.recipe
    where i.id = finish_make.item_id and i.set_id = machine
    returning i.id into item;
    -- 作っている間に消された品
    if not found then
      raise exception 'invalid_set';
    end if;
  end if;
  update public.makes m set item_id = item where m.id = make_id;
  return public.item_json(item, creator);
end
$$;

-- theme は自分の機械にだけ返す
create or replace function public.list_machines() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'color', s.color,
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
