-- 返す番号は appAccountToken として Apple の取引に入る
create function public.start_purchase(coins int) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  purchase uuid;
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  if public.coin_yen_left(uid) < 100 * coins then
    raise exception 'monthly_limit';
  end if;
  insert into public.purchases (user_id, coins) values (uid, start_purchase.coins)
  returning id into purchase;
  return purchase;
end
$$;

create function public.cancel_purchase(id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if (auth.jwt() ->> 'is_anonymous')::boolean then
    raise exception 'sign_in_required';
  end if;
  delete from public.purchases p
  where p.id = cancel_purchase.id and p.user_id = auth.uid() and p.paid_at is null;
end
$$;

-- 署名を確かめた取引だけを受け取る。サーバーだけが呼べる
create function public.confirm_purchase(purchase_id uuid, coins int, transaction_id text, sandbox boolean) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.purchases p
  set transaction_id = confirm_purchase.transaction_id,
    paid_at = coalesce(p.paid_at, now()),
    sandbox = confirm_purchase.sandbox
  where p.id = purchase_id
    and p.coins = confirm_purchase.coins
    and (p.transaction_id is null or p.transaction_id = confirm_purchase.transaction_id);
  if not found then
    raise exception 'purchase_invalid';
  end if;
end
$$;

-- 返金された取引は支払い済みでもあるので、支払いの確認より先に届いても同じ結果になる
create function public.refund_purchase(
  purchase_id uuid, coins int, transaction_id text, sandbox boolean, refunded boolean
) returns void
language plpgsql set search_path = ''
as $$
begin
  perform public.confirm_purchase(purchase_id, coins, transaction_id, sandbox);
  update public.purchases p
  set refunded_at = case when refunded then coalesce(p.refunded_at, now()) end
  where p.id = purchase_id;
end
$$;

grant execute on function
  public.start_purchase(int),
  public.cancel_purchase(uuid)
to authenticated;
