-- 合言葉を互いに入れ合うと友だちになり、互いの棚を見られる。
-- ほかの利用者は公開用の番号で指し、ログインの番号は返さない

-- 見間違える字を除いた8文字。乱数の uuid の、版の決まっていないバイトから作る
create function public.new_code() returns text
language sql volatile
as $$
  select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + get_byte(r.bytes, i) % 31, 1), '')
  from (select uuid_send(gen_random_uuid()) as bytes) r, unnest(array[0, 1, 2, 3, 4, 5, 10, 11]) i
$$;

alter table public.profiles
  add column public_id uuid not null unique default gen_random_uuid(),
  add column code text not null unique default public.new_code();

create or replace function public.profile_json(uid uuid) returns jsonb
language sql stable
return (
  select jsonb_build_object('nickname', public.nickname_json(uid), 'code', p.code)
  from public.profiles p where p.user_id = uid
);

-- 誰が誰の合言葉を入れたか。両向きの行がそろうと友だち
create table public.friendships (
  user_id uuid not null references auth.users on delete cascade,
  friend_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
create index on public.friendships (friend_id);
alter table public.friendships enable row level security;

create function public.blocked_between(a uuid, b uuid) returns boolean
language sql stable
return exists (
  select from public.blocks k
  where (k.user_id = a and k.creator_id = b) or (k.user_id = b and k.creator_id = a)
);

create function public.are_friends(a uuid, b uuid) returns boolean
language sql stable
return exists (select from public.friendships f where f.user_id = a and f.friend_id = b)
  and exists (select from public.friendships f where f.user_id = b and f.friend_id = a)
  and not public.blocked_between(a, b);

create function public.unfriend(a uuid, b uuid) returns void
language sql volatile
as $$
  delete from public.friendships f
  where (f.user_id = a and f.friend_id = b) or (f.user_id = b and f.friend_id = a)
$$;

-- どちら向きにブロックしても、友だちではなくなる
create function public.unfriend_blocked() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform public.lock_trades();
  perform public.unfriend(new.user_id, new.creator_id);
  return new;
end
$$;
create trigger unfriend_blocked after insert on public.blocks
for each row execute function public.unfriend_blocked();

-- 友だちになる、やめる、ブロックするは、交換と同じロックで順番に実行し、送り直しても同じ結果になる。
-- 無い合言葉、自分の合言葉、ブロックした相手の合言葉は、同じ返事にする
create function public.add_friend(code text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  other uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_trades();
  perform public.ensure_profile(uid);

  select p.user_id into other from public.profiles p where p.code = upper(add_friend.code);
  if other is null or other = uid or public.blocked_between(uid, other) then
    raise exception 'code_unavailable';
  end if;
  insert into public.friendships (user_id, friend_id) values (uid, other) on conflict do nothing;
  return jsonb_build_object('friend', public.are_friends(uid, other));
end
$$;

-- 自分が合言葉を入れた相手。friend でない相手は、こちらを入れるのを待っている
create function public.list_friends() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.public_id,
      'nickname', public.nickname_json(f.friend_id),
      'friend', public.are_friends(f.user_id, f.friend_id)
    )
    order by f.created_at, p.public_id
  ), '[]')
  from public.friendships f
  join public.profiles p on p.user_id = f.friend_id
  where f.user_id = auth.uid()
$$;

-- 友だちが開けて持っている品を、機械ごとに返す。品の見え方は、見る人の持ち物で決まる。
-- 下げた機械と、見る人がブロックした人の機械は返さない
create function public.friend_shelf(id uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  friend uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  select p.user_id into friend from public.profiles p where p.public_id = friend_shelf.id;
  if friend is null or not public.are_friends(uid, friend) then
    raise exception 'friend_unavailable';
  end if;
  return jsonb_build_object(
    'id', friend_shelf.id,
    'nickname', public.nickname_json(friend),
    'machines', (
      select coalesce(jsonb_agg(
        jsonb_build_object('id', s.id, 'name', s.name, 'items', held.items)
        order by s.created_at desc, s.id
      ), '[]')
      from public.sets s
      cross join lateral (
        select jsonb_agg(public.item_json(i.id, uid) order by i.secret, i.position) as items
        from public.items i
        where i.set_id = s.id and exists (
          select from public.capsules c
          where c.item_id = i.id and c.owner_id = friend and c.opened_at is not null
        )
      ) held
      where s.status = 'live' and held.items is not null and not exists (
        select from public.blocks b where b.user_id = uid and b.creator_id = s.creator_id
      )
    )
  );
end
$$;

-- やめると、両方の一覧から消える。自分が合言葉を入れていない相手には、何もしない
create function public.remove_friend(id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  other uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_trades();

  select f.friend_id into other from public.friendships f
  join public.profiles p on p.user_id = f.friend_id
  where f.user_id = uid and p.public_id = remove_friend.id;
  if found then
    perform public.unfriend(uid, other);
  end if;
end
$$;

-- 相手が先にやめていても、ブロックできる
create function public.block_friend(id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  other uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_trades();

  select p.user_id into other from public.profiles p where p.public_id = block_friend.id;
  if other is null or other = uid then
    raise exception 'friend_unavailable';
  end if;
  insert into public.blocks (user_id, creator_id) values (uid, other) on conflict do nothing;
end
$$;
grant execute on function
  public.add_friend(text),
  public.list_friends(),
  public.friend_shelf(uuid),
  public.remove_friend(uuid),
  public.block_friend(uuid)
to authenticated;

-- ブロックした人、ブロックされた人の募集は、互いの一覧に出ず、応じられない
create or replace function public.list_trades() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'mine', l.mine,
      'give', public.item_json(l.give_item_id, auth.uid()),
      'want', public.item_json(l.want_item_id, auth.uid()),
      'done', l.done,
      'canAccept', l.can_accept,
      'nickname', case when not l.mine then public.nickname_json(l.offered_by) end
    )
    order by l.can_accept desc, l.liked desc, l.surplus desc, l.created_at desc, l.id
  ), '[]')
  from (
    select t.id, t.created_at, t.want_item_id, c.item_id as give_item_id, true as mine,
      t.completed_at is not null as done, false as can_accept, false as liked, false as surplus,
      t.offered_by
    from public.trades t
    join public.capsules c on c.id = t.capsule_id
    where t.offered_by = auth.uid() and (t.completed_at is null or t.seen_at is null)
    union all
    (
      select t.id, t.created_at, t.want_item_id, c.item_id, false, false,
        public.spare_capsule(auth.uid(), t.want_item_id) is not null as can_accept,
        exists (select from public.wants w where w.user_id = auth.uid() and w.item_id = c.item_id) as liked,
        (
          select count(*) from public.capsules h
          where h.owner_id = auth.uid() and h.item_id = t.want_item_id and h.opened_at is not null
        ) > 1 as surplus,
        t.offered_by
      from public.trades t
      join public.capsules c on c.id = t.capsule_id
      where t.completed_at is null and t.offered_by <> auth.uid()
        and public.tradable(c.item_id) and public.tradable(t.want_item_id)
        and not public.blocked_between(auth.uid(), t.offered_by)
        and not exists (
          select from public.blocks b
          where b.user_id = auth.uid() and public.involves_creator(c.item_id, t.want_item_id, b.creator_id)
        )
      order by can_accept desc, liked desc, surplus desc, t.created_at desc, t.id
      limit 100
    )
  ) l
$$;

-- 受け取った品を返す。持っていなかったシークレットの名前は、手元に来て初めて読めるため
drop function public.accept_trade(uuid);
create function public.accept_trade(id uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  offered record;
  capsule uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_trades();

  if not exists (select from public.trades t where t.id = accept_trade.id and t.accepted_by = uid) then
    select t.capsule_id, t.want_item_id, c.item_id as give_item_id, t.offered_by into offered
    from public.trades t
    join public.capsules c on c.id = t.capsule_id
    where t.id = accept_trade.id and t.completed_at is null;
    if not found or offered.offered_by = uid or public.blocked_between(uid, offered.offered_by)
      or not public.tradable(offered.give_item_id) or not public.tradable(offered.want_item_id)
    then
      raise exception 'trade_unavailable';
    end if;
    capsule := public.spare_capsule(uid, offered.want_item_id);
    if capsule is null then
      raise exception 'not_owned';
    end if;

    update public.capsules c
    set owner_id = case when c.id = capsule then offered.offered_by else uid end
    where c.id in (capsule, offered.capsule_id);
    update public.trades t set completed_at = now(), accepted_by = uid where t.id = accept_trade.id;
  end if;
  return (
    select public.item_json(c.item_id, uid)
    from public.trades t
    join public.capsules c on c.id = t.capsule_id
    where t.id = accept_trade.id
  );
end
$$;

grant execute on function public.accept_trade(uuid) to authenticated;
