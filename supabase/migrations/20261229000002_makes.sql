-- 言葉からの作成。サーバーだけが呼べる。
-- 始める前に1回分を押さえ、AI から答えが返った回は数え、返らなかった回は数えない。
-- 番号はアプリが決め、同じ番号を送り直しても、済んだ回と途中の回では AI を呼ばない

-- null なら AI を呼んで作る。済んだ回の番号なら {"item": 品} か {"error": エラー名} を返し、
-- 作っている途中の番号は make_running
create function public.begin_make(id uuid, user_id uuid, machine_id uuid, words text, item_id uuid default null)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  old record;
begin
  -- 同じ番号が同時に届いても、1つずつ確かめる
  perform pg_advisory_xact_lock(hashtextextended(id::text, 0));
  select m.created_at, m.done_at, m.item_id, m.error, s.creator_id into old
  from public.makes m join public.sets s on s.id = m.set_id
  where m.id = begin_make.id;
  if found then
    if old.creator_id is distinct from user_id then
      raise exception 'invalid_set';
    end if;
    if old.done_at is not null then
      -- 保存した品が後で消されていれば invalid_set
      return case when old.item_id is null
        then jsonb_build_object('error', coalesce(old.error, 'invalid_set'))
        else jsonb_build_object('item', public.item_json(old.item_id, user_id))
      end;
    end if;
    if public.make_running(old.created_at, old.done_at) then
      raise exception 'make_running';
    end if;
    -- 途中で止まった回は、始めからやり直す
    delete from public.makes m where m.id = begin_make.id;
  end if;

  perform public.lock_editable_set(user_id, machine_id);
  if coalesce(char_length(words), 0) not between 1 and 60 or (
    item_id is not null and not exists (
      select from public.items i where i.id = begin_make.item_id and i.set_id = machine_id
    )
  ) then
    raise exception 'invalid_set';
  end if;
  if public.makes_left(machine_id) < 1 then
    raise exception 'make_limit';
  end if;
  insert into public.makes (id, set_id) values (begin_make.id, machine_id);
  return null;
end
$$;

-- 設計図を保存するのはこの関数だけ。item_id があればその品を作り直し、無ければ品を足す
create function public.finish_make(
  make_id uuid, name text, words text, recipe jsonb, item_id uuid default null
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
    insert into public.items (set_id, position, name, words, recipe)
    select machine, coalesce(max(i.position), 0) + 1, finish_make.name, finish_make.words, finish_make.recipe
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

-- 保存せずに回を終える。AI から答えが返った回は、画面へ返すエラー名を error に渡し、回数に数える。
-- 省くと数えず、同じ番号でもう一度作れる
create function public.drop_make(make_id uuid, error text default null) returns void
language plpgsql set search_path = ''
as $$
begin
  if error is null then
    delete from public.makes m where m.id = make_id and m.done_at is null;
  else
    update public.makes m set done_at = now(), error = drop_make.error
    where m.id = make_id and public.make_running(m.created_at, m.done_at);
  end if;
  if not found then
    raise exception 'make_failed';
  end if;
end
$$;
