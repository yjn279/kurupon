-- アプリができるのは、明示して許可した関数を呼ぶことだけ
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

create table public.sets (
  id uuid primary key default gen_random_uuid(),
  -- 作った人。空は運営の機械だけ。振り込み前の確認に使うので、退会しても番号を残す（利用者への参照にしない）
  creator_id uuid,
  name text not null check (char_length(name) between 1 and 20),
  color text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  status text not null default 'draft' check (status in ('draft', 'pending', 'live', 'returned', 'closed')),
  note text,
  -- このセットで言葉から作れる回数。運営が差し戻すときに増やす
  make_limit int not null default 20,
  created_at timestamptz not null default now()
);

create table public.items (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.sets on delete cascade,
  position int not null,
  name text not null check (char_length(name) between 1 and 20),
  -- 立体の設計図。品の見た目はこれだけが決める
  recipe jsonb not null,
  -- 元になった言葉。運営の品は空
  words text check (char_length(words) between 1 and 60),
  secret boolean not null default false,
  -- 並べ替えは1文で番号を入れ替えるので、重複は文の終わりに確かめる
  unique (set_id, position) deferrable
);

-- 言葉からの作成1回。番号はアプリが決める。done_at が入った回は、作れる回数を使い切っている
create table public.makes (
  id uuid primary key,
  set_id uuid not null references public.sets on delete cascade,
  created_at timestamptz not null default now(),
  done_at timestamptz,
  -- 済んだ回の結果。保存した品か、保存しなかった理由のエラー名
  item_id uuid references public.items on delete set null,
  error text check (error in ('words_refused', 'make_unusable'))
);
create index on public.makes (set_id);

create table public.capsules (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.items,
  owner_id uuid references auth.users on delete set null,
  -- 回した人と買った人の番号は、返金の悪用を振り込み前に調べるので、退会しても残す（利用者への参照にしない）
  pulled_by uuid,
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
  user_id uuid,
  coins int not null check (coins in (1, 10)),
  created_at timestamptz not null default now(),
  transaction_id text unique,
  paid_at timestamptz,
  refunded_at timestamptz,
  -- 反映した返金通知のうち、いちばん新しい物の署名の日時
  refund_notified_at timestamptz,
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

-- 交換の募集。出す1個と欲しい品を持つ。番号はアプリが決め、送り直しを同じ募集として扱う。
-- カプセルは成立後に持ち主が変わるので、出した人と応じた人はここに残す
create table public.trades (
  id uuid primary key,
  capsule_id uuid not null references public.capsules,
  want_item_id uuid not null references public.items on delete cascade,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  offered_by uuid references auth.users on delete set null,
  accepted_by uuid references auth.users on delete set null,
  -- 出した人が、成立を見た日時
  seen_at timestamptz
);
create index on public.trades (offered_by);
-- 同じ1個は、同時に1件にしか出せない
create unique index on public.trades (capsule_id) where completed_at is null;
create index on public.trades (want_item_id);

-- 収益の支払いの申請
create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  -- 申請した人。振り込みを終えるので、退会しても番号を残す（利用者への参照にしない）
  user_id uuid,
  yen int not null check (yen > 0),
  -- 運営からの連絡先。申請には必須で、保存期間が過ぎたら消す。行は残す（消すと、その額をもう一度申請できる）
  email text check (email like '_%@_%'),
  created_at timestamptz not null default now(),
  -- 振り込んだ日時。運営が書く
  paid_at timestamptz
);
create index on public.payouts (user_id);

-- 権限に加えた2段目の守り。方針を作らないので、表の持ち主とサーバーのほかは1行も読み書きできない
alter table public.sets enable row level security;
alter table public.items enable row level security;
alter table public.makes enable row level security;
alter table public.capsules enable row level security;
alter table public.purchases enable row level security;
alter table public.reports enable row level security;
alter table public.blocks enable row level security;
alter table public.trades enable row level security;
alter table public.payouts enable row level security;

create function public.jst_date(at timestamptz) returns date
language sql immutable
return (at at time zone 'Asia/Tokyo')::date;

-- until の時点の残高。省くと今の残高
create function public.coin_balance(uid uuid, until timestamptz default 'infinity') returns int
language sql stable
return (
  (select coalesce(sum(coins), 0) from public.purchases
    where user_id = uid and paid_at < until and (refunded_at is null or refunded_at >= until))
  - (select count(*) from public.capsules where pulled_by = uid and free_on is null and created_at < until)
  - greatest((select count(*) from public.sets where creator_id = uid and created_at < until) - 1, 0)
)::int;

-- Sandbox の購入は実際のお金ではないので、収益と数字に含めない
create function public.sandbox_user(uid uuid) returns boolean
language sql stable
return exists (select from public.purchases where user_id = uid and sandbox and paid_at is not null);

create function public.earned_yen(uid uuid) returns int
language sql stable
return (
  select coalesce(sum(c.creator_yen), 0)::int
  from public.capsules c
  join public.items i on i.id = c.item_id
  join public.sets s on s.id = i.set_id
  where s.creator_id = uid
);

-- まだ申請していない額
create function public.payable_yen(uid uuid) returns int
language sql stable
return public.earned_yen(uid)
  - (select coalesce(sum(yen), 0)::int from public.payouts where user_id = uid);

-- 月の枠には、今月支払いが済んだ物と、始めて24時間以内の未払いを数える
create function public.coin_yen_left(uid uuid) returns int
language sql stable
return (
  select greatest(10000 - 100 * coalesce(sum(coins), 0), 0)::int from public.purchases
  where user_id = uid and case
    when paid_at is null then created_at > now() - interval '24 hours'
    else date_trunc('month', public.jst_date(paid_at)::timestamp)
      = date_trunc('month', public.jst_date(now())::timestamp)
  end
);

-- 途中で止まった回は、2分で数えなくなる。AI の答えは45秒で打ち切るので、作っている途中の回はこれより短い
create function public.make_running(created_at timestamptz, done_at timestamptz) returns boolean
language sql stable
return done_at is null and created_at > now() - interval '2 minutes';

-- 言葉から作れる残りの回数
create function public.makes_left(set_id uuid) returns int
language sql stable
return (
  select s.make_limit - (
    select count(*) from public.makes m
    where m.set_id = s.id and (m.done_at is not null or public.make_running(m.created_at, m.done_at))
  )
  from public.sets s where s.id = makes_left.set_id
)::int;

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

-- 持っていないシークレットの名前は、作った本人のほかには返さない。影を描くので設計図は返す
create function public.item_json(item_id uuid, viewer uuid) returns jsonb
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
    'offered', h.offered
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
    'earnedYen', public.earned_yen(auth.uid()),
    'payableYen', public.payable_yen(auth.uid())
  )
$$;

create function public.list_machines() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'name', s.name,
      'color', s.color,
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

-- コインや回数を使う関数は、番号をアプリが決める。同じ利用者が同じ番号で送り直すと、
-- 何も使わずに最初の結果を返す（ほかの引数は読まない）。ほかの利用者の番号は断る。
-- 利用者ごとに順番に実行し、残高の確認と消費の間に割り込ませない
create function public.roll(id uuid, machine_id uuid, pay text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  today date := public.jst_date(now());
  creator uuid;
  yen int := 0;
  puller uuid;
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
    if exists (select from public.capsules where pulled_by = uid and free_on = today) then
      raise exception 'free_roll_used';
    end if;
  else
    if public.coin_balance(uid) < 1 then
      raise exception 'not_enough_coins';
    end if;
    if creator is not null and not public.sandbox_user(uid) then
      yen := 40;
    end if;
  end if;

  insert into public.capsules (id, item_id, owner_id, pulled_by, free_on, creator_yen)
  values (roll.id, public.draw_item(machine_id), uid, uid, case when pay = 'free' then today end, yen);
  return public.capsule_json(roll.id);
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

create function public.valid_set_label(name text, color text) returns boolean
language sql immutable
return coalesce(char_length(name) between 1 and 20 and color ~ '^#[0-9a-fA-F]{6}$', false);

-- 直せるのは、自分の作りかけと、戻されてまだ誰も回していないセット。
-- 行を押さえて、同じセットを直す呼び出しを順番に実行する
create function public.lock_editable_set(uid uuid, machine_id uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  perform from public.sets s
  where s.id = machine_id and s.creator_id = uid and s.status in ('draft', 'returned')
  for update;
  if not found or exists (
    select from public.capsules c join public.items i on i.id = c.item_id where i.set_id = machine_id
  ) then
    raise exception 'invalid_set';
  end if;
end
$$;

create function public.start_set(id uuid, name text, color text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  creator uuid;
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
  if exists (select from public.sets s where s.creator_id = uid) and public.coin_balance(uid) < 1 then
    raise exception 'not_enough_coins';
  end if;
  insert into public.sets (id, creator_id, name, color)
  values (start_set.id, uid, start_set.name, start_set.color);
end
$$;

-- 受け取るのは名前、色、品の順番、品名、シークレットだけ。並べていない品は、並べた品の後ろに残る
create function public.save_set(machine_id uuid, draft jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_editable_set(auth.uid(), machine_id);

  if not public.valid_set_label(draft ->> 'name', draft ->> 'color')
    or jsonb_typeof(draft -> 'items') is distinct from 'array'
  then
    raise exception 'invalid_set';
  end if;
  if exists (
    select from jsonb_array_elements(draft -> 'items') e
    where coalesce(char_length(e ->> 'name'), 0) not between 1 and 20
      or jsonb_typeof(e -> 'secret') is distinct from 'boolean'
      or not exists (
        select from public.items i where i.set_id = machine_id and i.id::text = e ->> 'id'
      )
  ) or (
    select count(*) <> count(distinct e ->> 'id') from jsonb_array_elements(draft -> 'items') e
  ) then
    raise exception 'invalid_set';
  end if;

  update public.sets s set name = draft ->> 'name', color = draft ->> 'color' where s.id = machine_id;
  update public.items i set name = e ->> 'name', secret = (e ->> 'secret')::boolean
  from jsonb_array_elements(draft -> 'items') e
  where i.set_id = machine_id and i.id::text = e ->> 'id';
  update public.items i set position = o.position
  from (
    select x.id, row_number() over (order by t.n nulls last, x.position) as position
    from public.items x
    left join jsonb_array_elements(draft -> 'items') with ordinality as t (e, n) on x.id::text = t.e ->> 'id'
    where x.set_id = machine_id
  ) o
  where i.id = o.id;
end
$$;

create function public.remove_item(item_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_editable_set(
    auth.uid(), (select i.set_id from public.items i where i.id = remove_item.item_id)
  );
  delete from public.items i where i.id = remove_item.item_id;
end
$$;

create function public.submit_set(machine_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform public.lock_editable_set(auth.uid(), machine_id);

  -- 作っている途中の回があると、審査に出した後で中身が変わる
  if exists (
    select from public.makes m where m.set_id = machine_id and public.make_running(m.created_at, m.done_at)
  ) or not (
    select count(*) filter (where not i.secret) between 4 and 8 and count(*) filter (where i.secret) <= 2
    from public.items i where i.set_id = machine_id
  ) then
    raise exception 'invalid_set';
  end if;

  update public.sets s set status = 'pending', note = null where s.id = machine_id;
end
$$;

-- 通報とブロックができるのは、並んだことのある他人の機械。退会した人の機械には使えない
create function public.other_creator(machine_id uuid) returns uuid
language plpgsql stable
as $$
declare
  creator uuid;
begin
  select s.creator_id into creator from public.sets s
  where s.id = machine_id and s.status in ('live', 'closed') and s.creator_id <> auth.uid()
    and exists (select from auth.users u where u.id = s.creator_id);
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
  public.roll(uuid, uuid, text),
  public.list_capsules(),
  public.open_capsule(uuid),
  public.start_set(uuid, text, text),
  public.save_set(uuid, jsonb),
  public.remove_item(uuid),
  public.submit_set(uuid),
  public.report_machine(uuid),
  public.block_creator(uuid)
to authenticated;
