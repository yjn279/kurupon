-- セットを作る値段は、1台3枚。
-- 残高は、セットごとに残した支払いの枚数を引いて数える
alter table public.sets add column paid_coins int not null default 0 check (paid_coins >= 0);

-- until の時点の残高。省くと今の残高
create or replace function public.coin_balance(uid uuid, until timestamptz default 'infinity') returns int
language sql stable
return (
  (select coalesce(sum(coins), 0) from public.purchases
    where user_id = uid and paid_at < until and (refunded_at is null or refunded_at >= until))
  - (select count(*) from public.capsules where pulled_by = uid and free_on is null and created_at < until)
  - (select coalesce(sum(paid_coins), 0) from public.sets where creator_id = uid and created_at < until)
)::int;

create or replace function public.start_set(id uuid, name text, color text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  creator uuid;
  cost constant int := 3;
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
  if public.coin_balance(uid) < cost then
    raise exception 'not_enough_coins';
  end if;
  insert into public.sets (id, creator_id, name, color, paid_coins)
  values (start_set.id, uid, start_set.name, start_set.color, cost);
end
$$;
