-- セットを作る値段。1台目は0枚、2台目からは3枚。
-- 残高は、セットごとに残した支払いの枚数を引いて数える
alter table public.sets add column paid_coins int not null default 0 check (paid_coins >= 0);

-- 列を足す時点で今あるセットは、作った人の1台目が0枚、ほかが1枚
update public.sets s set paid_coins = 1
where exists (
  select from public.sets o where o.creator_id = s.creator_id and (o.created_at, o.id) < (s.created_at, s.id)
);

-- until の時点の残高。省くと今の残高
create or replace function public.coin_balance(uid uuid, until timestamptz default 'infinity') returns int
language sql stable
return (
  (select coalesce(sum(coins), 0) from public.purchases
    where user_id = uid and paid_at < until and (refunded_at is null or refunded_at >= until))
  - (select count(*) from public.capsules where pulled_by = uid and free_on is null and created_at < until)
  - (select coalesce(sum(paid_coins), 0) from public.sets where creator_id = uid and created_at < until)
)::int;

-- 次に作るセットに要る枚数
create function public.next_set_coins(uid uuid) returns int
language sql stable
return case when exists (select from public.sets where creator_id = uid) then 3 else 0 end;

create or replace function public.my_state() returns jsonb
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
    'nextSetCoins', public.next_set_coins(auth.uid()),
    'earnedYen', public.earned_yen(auth.uid()),
    'payableYen', public.payable_yen(auth.uid())
  )
$$;

create or replace function public.start_set(id uuid, name text, color text) returns void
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

  if not public.valid_set_label(name, color) then
    raise exception 'invalid_set';
  end if;
  cost := public.next_set_coins(uid);
  -- 返金で残高がマイナスでも、無料の1台目は作れる
  if cost > 0 and public.coin_balance(uid) < cost then
    raise exception 'not_enough_coins';
  end if;
  insert into public.sets (id, creator_id, name, color, paid_coins)
  values (start_set.id, uid, start_set.name, start_set.color, cost);
end
$$;
