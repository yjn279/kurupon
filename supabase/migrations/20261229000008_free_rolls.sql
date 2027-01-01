-- 無料の回数。初めて回した日を1日目として、1日目は10回、2日目と3日目は5回、4日目から7日目は3回、
-- 8日目からは1回。回した日が7の倍数になる日は1回多い

-- その日の何回目の無料か。無料で回した記録は、必ず番号を持つ
alter table public.capsules add column free_no int check (free_no > 0);
update public.capsules set free_no = 1 where free_on is not null;
alter table public.capsules add check ((free_on is null) = (free_no is null));

-- 同じ日の同じ番号の無料は、1人1つ
drop index public.capsules_pulled_by_free_on_idx;
create unique index on public.capsules (pulled_by, free_on, free_no) where free_on is not null;

-- きょうの無料のあと回数 freeRolls と、たまった日数 stamps（0〜7）。見本版の src/lib/model.ts の freeState と同じ式。
-- 回した日は、無料かコインで1回以上回した日本時間の日付。きょうの前後で回数が変わらないように、きょうを含めて数える
create function public.free_state(uid uuid) returns jsonb
language sql stable
return (
  with dates as (
    select
      count(distinct public.jst_date(created_at)) filter (where public.jst_date(created_at) < public.jst_date(now()))::int
        as past,
      -- 初めて回した日を1日目とした、きょうの番号
      coalesce(public.jst_date(now()) - min(public.jst_date(created_at)), 0) + 1 as day,
      coalesce(bool_or(public.jst_date(created_at) = public.jst_date(now())), false) as rolled,
      count(*) filter (where free_on = public.jst_date(now()))::int as used
    from public.capsules
    where pulled_by = uid
  )
  select jsonb_build_object(
    'freeRolls', greatest(
      case when day = 1 then 10 when day <= 3 then 5 when day <= 7 then 3 else 1 end + ((past + 1) % 7 = 0)::int - used,
      0
    ),
    'stamps', case when (past + 1) % 7 = 0 then 7 else (past + rolled::int) % 7 end
  )
  from dates
);

create or replace function public.my_state() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'anonymous', (auth.jwt() ->> 'is_anonymous')::boolean,
    'coins', public.coin_balance(auth.uid()),
    'coinYenLeft', public.coin_yen_left(auth.uid()),
    'nextSetCoins', public.next_set_coins(auth.uid()),
    'earnedYen', public.earned_yen(auth.uid()),
    'payableYen', public.payable_yen(auth.uid())
  ) || public.free_state(auth.uid())
$$;

-- コインや回数を使う関数は、番号をアプリが決める。同じ利用者が同じ番号で送り直すと、
-- 何も使わずに最初の結果を返す（ほかの引数は読まない）。ほかの利用者の番号は断る。
-- 利用者ごとに順番に実行し、残高や回数の確認と消費の間に割り込ませない
create or replace function public.roll(id uuid, machine_id uuid, pay text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := public.jst_date(now());
  creator uuid;
  yen int := 0;
  puller uuid;
  free int;
begin
  if pay is distinct from 'free' and pay is distinct from 'coin' then
    raise exception 'invalid_pay';
  end if;
  if pay = 'coin' and (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  select c.pulled_by into puller from public.capsules c where c.id = roll.id;
  if found then
    if puller is distinct from uid then
      raise exception 'machine_unavailable';
    end if;
    return public.capsule_json(roll.id);
  end if;

  select s.creator_id into creator from public.sets s
  where s.id = machine_id and s.status = 'live'
  for share;
  if not found then
    raise exception 'machine_unavailable';
  end if;

  if pay = 'free' then
    if (public.free_state(uid) ->> 'freeRolls')::int = 0 then
      raise exception 'free_roll_used';
    end if;
    select coalesce(max(c.free_no), 0) + 1 into free from public.capsules c
    where c.pulled_by = uid and c.free_on = today;
  else
    if public.coin_balance(uid) < 1 then
      raise exception 'not_enough_coins';
    end if;
    if creator is not null and not public.sandbox_user(uid) then
      yen := 40;
    end if;
  end if;

  insert into public.capsules (id, item_id, owner_id, pulled_by, free_on, free_no, creator_yen)
  values (
    roll.id, public.draw_item(machine_id), uid, uid, case when pay = 'free' then today end, free, yen
  );
  return public.capsule_json(roll.id);
end
$$;
