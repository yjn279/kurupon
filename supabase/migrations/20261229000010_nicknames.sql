-- 呼び名。用意した言葉2つと2けたの数で、同じ呼び名の利用者はいない。
-- 言葉の一覧はアプリ（src/lib/model.ts）が持ち、ここでは番号だけを扱う
create table public.profiles (
  user_id uuid primary key references auth.users on delete cascade,
  word1 int not null check (word1 between 0 and 23),
  word2 int not null check (word2 between 0 and 23),
  number int not null check (number between 10 and 99),
  unique (word1, word2, number)
);
alter table public.profiles enable row level security;

-- 呼び名を決める処理は、1つのロックで順番に実行する。同時に作っても重ならない
create function public.lock_nicknames() returns void
language sql volatile
return pg_advisory_xact_lock(hashtextextended('nicknames', 0));

-- 呼び名の無い利用者に、空いている組から割り当てる
create function public.ensure_profile(uid uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  if exists (select from public.profiles p where p.user_id = uid) then
    return;
  end if;
  perform public.lock_nicknames();
  -- 退会した後も、ログインの鍵は期限まで通る
  if not exists (select from auth.users u where u.id = uid) then
    raise exception 'sign_in_required';
  end if;
  if exists (select from public.profiles p where p.user_id = uid) then
    return;
  end if;
  insert into public.profiles (user_id, word1, word2, number)
  select uid, a, b, n
  from generate_series(0, 23) a, generate_series(0, 23) b, generate_series(10, 99) n
  where not exists (select from public.profiles p where p.word1 = a and p.word2 = b and p.number = n)
  order by random()
  limit 1;
  if not found then
    raise exception 'nickname_full';
  end if;
end
$$;

create function public.nickname_json(uid uuid) returns jsonb
language sql stable
return (
  select jsonb_build_object('first', p.word1, 'second', p.word2, 'number', p.number)
  from public.profiles p where p.user_id = uid
);

-- 本人に返す物
create function public.profile_json(uid uuid) returns jsonb
language sql stable
return jsonb_build_object('nickname', public.nickname_json(uid));

create function public.my_profile() returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.ensure_profile(auth.uid());
  return public.profile_json(auth.uid());
end
$$;

-- 言葉を選び直す。数はここで空いている物から決める。今と同じ言葉なら、何も変えない
create function public.set_nickname(first int, second int) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  free int;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.ensure_profile(uid);
  perform public.lock_nicknames();
  if exists (
    select from public.profiles p where p.user_id = uid and p.word1 = first and p.word2 = second
  ) then
    return public.profile_json(uid);
  end if;
  select n into free from generate_series(10, 99) n
  where not exists (select from public.profiles p where p.word1 = first and p.word2 = second and p.number = n)
  order by random()
  limit 1;
  if not found then
    raise exception 'nickname_full';
  end if;
  update public.profiles p set word1 = first, word2 = second, number = free where p.user_id = uid;
  return public.profile_json(uid);
end
$$;
grant execute on function public.my_profile(), public.set_nickname(int, int) to authenticated;

-- 募集中の人に、呼び名を割り当てる
select public.ensure_profile(t.offered_by)
from (select distinct offered_by from public.trades where completed_at is null and offered_by is not null) t;

-- ほかの人の募集には、出した人の呼び名を添える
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
        and not exists (
          select from public.blocks b
          where b.user_id = auth.uid() and public.involves_creator(c.item_id, t.want_item_id, b.creator_id)
        )
      order by can_accept desc, liked desc, surplus desc, t.created_at desc, t.id
      limit 100
    )
  ) l
$$;

-- 募集を出す人には、呼び名がある
create or replace function public.offer_trade(id uuid, give_item_id uuid, want_item_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  capsule uuid;
  offerer uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_trades();

  select t.offered_by into offerer from public.trades t where t.id = offer_trade.id;
  if found then
    if offerer is distinct from auth.uid() then
      raise exception 'trade_unavailable';
    end if;
    return;
  end if;

  capsule := public.spare_capsule(auth.uid(), give_item_id);
  if capsule is null then
    raise exception 'not_owned';
  end if;
  if give_item_id is not distinct from want_item_id
    or not public.tradable(give_item_id) or not public.tradable(want_item_id)
    or (select i.secret from public.items i where i.id = give_item_id)
      <> (select i.secret from public.items i where i.id = want_item_id)
    or exists (
      select from public.blocks b
      where b.user_id = auth.uid() and public.involves_creator(give_item_id, want_item_id, b.creator_id)
    )
  then
    raise exception 'trade_unavailable';
  end if;
  perform public.ensure_profile(auth.uid());
  insert into public.trades (id, capsule_id, want_item_id, offered_by)
  values (offer_trade.id, capsule, offer_trade.want_item_id, auth.uid());
end
$$;
