-- 交換、収益の申請、匿名の持ち物の引き継ぎ、退会、日ごとの数字。
-- 持ち主を入れ替える処理は、1つのロックで順番に実行する。互いに待ち合って固まらない
create function public.lock_trades() returns void
language sql volatile
return pg_advisory_xact_lock(hashtextextended('trades', 0));

-- 交換できるのは、並んでいる機械の品
create function public.tradable(item_id uuid) returns boolean
language sql stable
return exists (
  select from public.items i join public.sets s on s.id = i.set_id
  where i.id = item_id and s.status = 'live'
);

-- 交換に使える1個。開けて持っていて、まだ出していない物
create function public.spare_capsule(uid uuid, item_id uuid) returns uuid
language sql stable
return (
  select c.id from public.capsules c
  where c.owner_id = uid and c.item_id = spare_capsule.item_id and c.opened_at is not null
    and not exists (select from public.trades t where t.capsule_id = c.id and t.completed_at is null)
  order by c.created_at, c.id
  limit 1
);

create function public.involves_creator(give_item_id uuid, want_item_id uuid, creator_id uuid) returns boolean
language sql stable
return exists (
  select from public.items i join public.sets s on s.id = i.set_id
  where i.id in (give_item_id, want_item_id) and s.creator_id = involves_creator.creator_id
);

-- ブロックした人の品を含む交換はしないので、自分の募集は取り消す
create function public.cancel_blocked_trades() returns trigger
language plpgsql set search_path = ''
as $$
begin
  perform public.lock_trades();
  delete from public.trades t
  using public.capsules c
  where c.id = t.capsule_id and t.offered_by = new.user_id and t.completed_at is null
    and public.involves_creator(c.item_id, t.want_item_id, new.creator_id);
  return new;
end
$$;
create trigger cancel_blocked_trades after insert on public.blocks
for each row execute function public.cancel_blocked_trades();

-- 自分の募集は、取り消せるように全部返す。成立した物も、見たことにするまで返す。
-- ほかの人の募集は100件まで。下げた機械の品を含む物（応じられない）と、ブロックした人の品を含む物は返さない
create function public.list_trades() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'mine', l.mine,
      'give', public.item_json(l.give_item_id, auth.uid()),
      'want', public.item_json(l.want_item_id, auth.uid()),
      'done', l.done,
      'canAccept', not l.mine and public.spare_capsule(auth.uid(), l.want_item_id) is not null
    )
    order by l.created_at desc, l.id
  ), '[]')
  from (
    select t.id, t.created_at, t.want_item_id, c.item_id as give_item_id, true as mine,
      t.completed_at is not null as done
    from public.trades t
    join public.capsules c on c.id = t.capsule_id
    where t.offered_by = auth.uid() and (t.completed_at is null or t.seen_at is null)
    union all
    (
      select t.id, t.created_at, t.want_item_id, c.item_id, false, false
      from public.trades t
      join public.capsules c on c.id = t.capsule_id
      where t.completed_at is null and t.offered_by <> auth.uid()
        and public.tradable(c.item_id) and public.tradable(t.want_item_id)
        and not exists (
          select from public.blocks b
          where b.user_id = auth.uid() and public.involves_creator(c.item_id, t.want_item_id, b.creator_id)
        )
      order by t.created_at desc, t.id
      limit 100
    )
  ) l
$$;

-- 出す、応じる、取り消す、見たことにするは、返事が届かず送り直しても、1回分だけ起きて同じ結果を返す
create function public.offer_trade(id uuid, give_item_id uuid, want_item_id uuid) returns void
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

create function public.accept_trade(id uuid) returns void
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

  if exists (select from public.trades t where t.id = accept_trade.id and t.accepted_by = uid) then
    return;
  end if;
  select t.capsule_id, t.want_item_id, c.item_id as give_item_id, t.offered_by into offered
  from public.trades t
  join public.capsules c on c.id = t.capsule_id
  where t.id = accept_trade.id and t.completed_at is null;
  if not found or offered.offered_by = uid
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
end
$$;

create function public.cancel_trade(id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_trades();

  delete from public.trades t
  where t.id = cancel_trade.id and t.offered_by = auth.uid() and t.completed_at is null;
  -- 残っているのは、成立した物と、ほかの人の募集
  if exists (select from public.trades t where t.id = cancel_trade.id) then
    raise exception 'trade_unavailable';
  end if;
end
$$;

create function public.see_trade(id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  update public.trades t set seen_at = coalesce(t.seen_at, now())
  where t.id = see_trade.id and t.offered_by = auth.uid() and t.completed_at is not null;
  if not found then
    raise exception 'trade_unavailable';
  end if;
end
$$;

-- 申請していない額の全部を申請して、その額を返す。同じ番号の送り直しは増やさず、最初に記録した額を返す
create function public.request_payout(id uuid, email text) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  requester uuid;
  amount int;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  select p.user_id, p.yen into requester, amount from public.payouts p where p.id = request_payout.id;
  if found then
    if requester is distinct from uid then
      raise exception 'payout_too_small';
    end if;
    return amount;
  end if;

  -- 退会した後も、ログインの鍵は期限まで通る。未申請の収益は退会で失われる
  if not exists (select from auth.users u where u.id = uid) then
    raise exception 'sign_in_required';
  end if;
  if request_payout.email is null then
    raise exception 'invalid_email';
  end if;
  amount := public.payable_yen(uid);
  if amount < 3000 then
    raise exception 'payout_too_small';
  end if;
  insert into public.payouts (id, user_id, yen, email)
  values (request_payout.id, uid, amount, request_payout.email);
  return amount;
end
$$;

-- 匿名のログインの番号を知っている本人だけが引き継げる。返すのは引き継げなかった品の数
create function public.adopt_anonymous(session_id uuid) returns int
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

  -- 同じ日の無料が重なる1個は移さない。持ち主は匿名の利用者と一緒に空になる
  update public.capsules c set owner_id = uid, pulled_by = uid
  where c.pulled_by = anonymous and not exists (
    select from public.capsules mine where mine.pulled_by = uid and mine.free_on = c.free_on
  );
  -- 残った1個は、同じ人を2人と数えないように、回した人も空にする
  update public.capsules c set pulled_by = null where c.pulled_by = anonymous;
  get diagnostics left_behind = row_count;

  insert into public.blocks (user_id, creator_id)
  select uid, b.creator_id from public.blocks b where b.user_id = anonymous and b.creator_id <> uid
  on conflict do nothing;

  delete from auth.users u where u.id = anonymous;
  return left_behind;
end
$$;

-- データと利用者を1つの処理で消す。サーバーだけが呼べる。ほかの参照は、利用者を消すと空になるか一緒に消える。
-- 利用者ごとのロックと交換のロックを最後まで持つので、途中で機械、申請、募集は増えない
create function public.delete_account_data(user_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(user_id::text, 0));
  perform public.lock_trades();
  delete from public.trades t where t.offered_by = delete_account_data.user_id and t.completed_at is null;

  -- 並んだ機械は、持っている人の棚に残るので下げる。並ばなかったセットは消す
  update public.sets s set status = 'closed'
  where s.creator_id = delete_account_data.user_id and (
    s.status = 'live' or exists (
      select from public.capsules c join public.items i on i.id = c.item_id where i.set_id = s.id
    )
  );
  delete from public.sets s where s.creator_id = delete_account_data.user_id and s.status <> 'closed';
  delete from auth.users u where u.id = delete_account_data.user_id;
end
$$;

-- 運営が見る数字。最初に回された日から今日まで、日本の日付で1日1行
create view public.daily_numbers as
with rolls as (
  select c.pulled_by as user_id, public.jst_date(c.created_at) as day, c.free_on is null as paid
  from public.capsules c
  where c.pulled_by is not null and not public.sandbox_user(c.pulled_by)
),
buyers as (
  select distinct p.user_id from public.purchases p
  where p.paid_at is not null and not public.sandbox_user(p.user_id)
    -- 退会した人のコインは失われるので、未使用に数えない
    and exists (select from auth.users u where u.id = p.user_id)
),
days as (
  select d::date as day, (d + interval '1 day') at time zone 'Asia/Tokyo' as ends
  from generate_series(
    (select public.jst_date(min(c.created_at)) from public.capsules c)::timestamp,
    public.jst_date(now())::timestamp,
    interval '1 day'
  ) d
)
select
  d.day,
  (select count(distinct r.user_id) from rolls r where r.day = d.day)::int as rollers,
  (select count(distinct r.user_id) from rolls r where r.day = d.day and exists (
    select from rolls n where n.user_id = r.user_id and n.day = d.day + 1
  ))::int as returned,
  (select count(distinct r.user_id) from rolls r where r.day = d.day and r.paid)::int as payers,
  (select count(*) from rolls r where r.day = d.day and r.paid)::int as paid_rolls,
  (select count(*) from public.sets s
    where public.jst_date(s.created_at) = d.day and s.status <> 'draft' and s.creator_id is not null
  )::int as sets_created,
  (select count(*) from public.trades t where public.jst_date(t.completed_at) = d.day)::int as trades_completed,
  (select coalesce(sum(greatest(public.coin_balance(b.user_id, d.ends), 0)), 0) from buyers b)::int as unused_coins
from days d;

grant execute on function
  public.list_trades(),
  public.offer_trade(uuid, uuid, uuid),
  public.accept_trade(uuid),
  public.cancel_trade(uuid),
  public.see_trade(uuid),
  public.request_payout(uuid, text),
  public.adopt_anonymous(uuid)
to authenticated;
