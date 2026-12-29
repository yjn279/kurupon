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

-- 署名を確かめた取引だけを受け取る。サーバーだけが呼べる。
-- revoked は取引に返金済みの印がある物で、返金した購入として記録する。返金通知が届いた後は、通知に従う
create function public.confirm_purchase(
  purchase_id uuid, coins int, transaction_id text, sandbox boolean, revoked boolean default false
) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.purchases p
  set transaction_id = confirm_purchase.transaction_id,
    paid_at = coalesce(p.paid_at, now()),
    sandbox = confirm_purchase.sandbox,
    refunded_at = case
      when revoked and p.refund_notified_at is null then coalesce(p.refunded_at, now())
      else p.refunded_at
    end
  where p.id = purchase_id
    and p.coins = confirm_purchase.coins
    and (p.transaction_id is null or p.transaction_id = confirm_purchase.transaction_id);
  if not found then
    raise exception 'purchase_invalid';
  end if;
end
$$;

-- 返金された取引は支払い済みでもあるので、支払いの確認より先に届いても同じ結果になる。
-- 通知は遅れて送り直されるので、署名の日時が反映済みより新しい物だけを使う
create function public.refund_purchase(
  purchase_id uuid, coins int, transaction_id text, sandbox boolean, refunded boolean, signed_at timestamptz
) returns void
language plpgsql set search_path = ''
as $$
begin
  perform public.confirm_purchase(purchase_id, coins, transaction_id, sandbox);
  update public.purchases p
  set refunded_at = case when refunded then coalesce(p.refunded_at, now()) end,
    refund_notified_at = signed_at
  where p.id = purchase_id and (p.refund_notified_at is null or p.refund_notified_at < signed_at);
end
$$;

grant execute on function
  public.start_purchase(int),
  public.cancel_purchase(uuid)
to authenticated;
