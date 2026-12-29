-- 言葉からの作成。サーバーだけが呼べる。
-- 始める前に1回分を押さえ、AI から答えが返った回は数え、返らなかった回は数えない

create function public.begin_make(user_id uuid, machine_id uuid, words text, item_id uuid default null) returns uuid
language plpgsql set search_path = ''
as $$
declare
  make uuid;
begin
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
  insert into public.makes (set_id) values (machine_id) returning id into make;
  return make;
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
  return public.item_json(item, creator);
end
$$;

-- 保存せずに回を終える。counted は回数に数えるかどうかで、AI から答えが返った回は数える
create function public.drop_make(make_id uuid, counted boolean) returns void
language plpgsql set search_path = ''
as $$
begin
  if counted then
    update public.makes m set done_at = now()
    where m.id = make_id and public.make_running(m.created_at, m.done_at);
  else
    delete from public.makes m where m.id = make_id and m.done_at is null;
  end if;
  if not found then
    raise exception 'make_failed';
  end if;
end
$$;
