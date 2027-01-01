-- 品の「ほしい」の印、合う募集が先の交換の一覧、シークレットと定番を分けた交換
create table public.wants (
  user_id uuid not null references auth.users on delete cascade,
  item_id uuid not null references public.items on delete cascade,
  primary key (user_id, item_id)
);
alter table public.wants enable row level security;

-- 登録なしでも付けられる。送り直しても同じ結果になる
create function public.set_want(item_id uuid, wanted boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if wanted then
    insert into public.wants (user_id, item_id) values (auth.uid(), set_want.item_id) on conflict do nothing;
  else
    delete from public.wants w where w.user_id = auth.uid() and w.item_id = set_want.item_id;
  end if;
end
$$;
grant execute on function public.set_want(uuid, boolean) to authenticated;

-- 持っていないシークレットの名前は、作った本人のほかには返さない。影を描くので設計図は返す
create or replace function public.item_json(item_id uuid, viewer uuid) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'id', i.id,
    'machineId', s.id,
    'machineName', s.name,
    'name', case when v.visible then i.name end,
    'recipe', i.recipe,
    'words', case when s.creator_id = viewer then i.words end,
    'secret', i.secret,
    'rate', r.rate::float8,
    'owned', h.owned,
    'offered', h.offered,
    'wanted', exists (select from public.wants w where w.user_id = viewer and w.item_id = i.id)
  )
  from public.items i
  join public.sets s on s.id = i.set_id
  join public.item_rates(s.id) r on r.item_id = i.id
  cross join lateral (
    select count(*) as owned, count(t.id) as offered
    from public.capsules c
    left join public.trades t on t.capsule_id = c.id and t.completed_at is null
    where c.item_id = i.id and c.owner_id = viewer and c.opened_at is not null
  ) h
  cross join lateral (
    select not i.secret or h.owned > 0 or s.creator_id is not distinct from viewer as visible
  ) v
  where i.id = item_json.item_id
$$;

-- 自分の募集は、取り消せるように全部返す。成立した物も、見たことにするまで返す。
-- ほかの人の募集は、応じられる、出る品がほしい物、渡す品を2個以上持っている、新しい、の順に100件まで。
-- 下げた機械の品を含む物（応じられない）と、ブロックした人の品を含む物は返さない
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
      'canAccept', l.can_accept
    )
    order by l.can_accept desc, l.liked desc, l.surplus desc, l.created_at desc, l.id
  ), '[]')
  from (
    select t.id, t.created_at, t.want_item_id, c.item_id as give_item_id, true as mine,
      t.completed_at is not null as done, false as can_accept, false as liked, false as surplus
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
        ) > 1 as surplus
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

-- 出す、応じる、取り消す、見たことにするは、返事が届かず送り直しても、1回分だけ起きて同じ結果を返す。
-- シークレットはシークレットと、定番は定番と交換する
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
  insert into public.trades (id, capsule_id, want_item_id, offered_by)
  values (offer_trade.id, capsule, offer_trade.want_item_id, auth.uid());
end
$$;

-- シークレットと定番の募集は作れないので、募集中の物は取り下げる。出していた品は持ち主の手元に残る
delete from public.trades t
using public.capsules c, public.items g, public.items w
where c.id = t.capsule_id and g.id = c.item_id and w.id = t.want_item_id
  and g.secret <> w.secret and t.completed_at is null;

-- 匿名のログインの番号を知っている本人だけが引き継げる。返すのは引き継げなかった品の数
create or replace function public.adopt_anonymous(session_id uuid) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  anonymous uuid;
  left_behind int;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  select u.id into anonymous
  from auth.sessions s join auth.users u on u.id = s.user_id
  where s.id = adopt_anonymous.session_id and u.is_anonymous;
  if not found then
    return 0;
  end if;
  -- roll と同じく、利用者ごとのロック、利用者の行の順に押さえる
  perform pg_advisory_xact_lock(hashtextextended(anonymous::text, 0));
  perform from auth.users u where u.id = anonymous for update;
  if not found then
    return 0;
  end if;

  -- 口座がまだ回していなければ、全部移す。回していれば、口座が無料で回していない日の、最初の1個だけを移す。
  -- 2つの副問い合わせは、移す前の口座の記録を見る。移さない品の持ち主は、匿名の利用者と一緒に空になる
  update public.capsules c set owner_id = uid, pulled_by = uid
  where c.pulled_by = anonymous and (
    not exists (select from public.capsules mine where mine.pulled_by = uid)
    or c.free_no = 1 and not exists (
      select from public.capsules mine where mine.pulled_by = uid and mine.free_on = c.free_on
    )
  );
  -- 残った品は、同じ人を2人と数えないように、回した人も空にする
  update public.capsules c set pulled_by = null where c.pulled_by = anonymous;
  get diagnostics left_behind = row_count;

  insert into public.blocks (user_id, creator_id)
  select uid, b.creator_id from public.blocks b where b.user_id = anonymous and b.creator_id <> uid
  on conflict do nothing;

  insert into public.wants (user_id, item_id)
  select uid, w.item_id from public.wants w where w.user_id = anonymous
  on conflict do nothing;

  delete from auth.users u where u.id = anonymous;
  return left_behind;
end
$$;
