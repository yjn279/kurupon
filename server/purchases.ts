// 署名を確かめた取引を購入の行に反映する。どちらの関数も1つの取引の中で呼ぶ
import { refuse, type verifyTransaction } from './apple.ts'

type Transaction = Awaited<ReturnType<typeof verifyTransaction>>

/**
 * 支払い済みにする。同じ取引は何度届いても同じ結果。
 * revoked は取引に返金済みの印がある物で、返金した購入として記録する。返金の通知が届いた後は、通知に従う
 */
export function confirmPurchase(
  sql: SqlStorage,
  { purchaseId, coins, transactionId, sandbox, revoked }: Transaction,
  now: string,
) {
  const updated = sql
    .exec(
      `UPDATE purchases SET transaction_id = ?, paid_at = coalesce(paid_at, ?), sandbox = ?,
         refunded_at = CASE WHEN ? AND refund_notified_at IS NULL THEN coalesce(refunded_at, ?) ELSE refunded_at END
       WHERE id = ? AND coins = ? AND (transaction_id IS NULL OR transaction_id = ?)
         AND NOT EXISTS (SELECT 1 FROM purchases WHERE transaction_id = ? AND id <> ?)
       RETURNING id`,
      transactionId,
      now,
      Number(sandbox),
      Number(revoked),
      now,
      purchaseId,
      coins,
      transactionId,
      transactionId,
      purchaseId,
    )
    .toArray()
  if (updated.length === 0) throw refuse('購入の行と合わない')
}

/**
 * 返金と返金の取り消し。返金された取引は支払い済みでもあるので、支払いの確認より先に届いても同じ結果になる。
 * 通知は遅れて送り直されるので、署名の日時が反映済みより新しい物だけを使う
 */
export function refundPurchase(
  sql: SqlStorage,
  transaction: Transaction,
  { refunded, signedAt }: { refunded: boolean; signedAt: string },
  now: string,
) {
  // 返金かどうかは、取引の印ではなく通知の種類で決める
  confirmPurchase(sql, { ...transaction, revoked: false }, now)
  sql.exec(
    `UPDATE purchases SET refunded_at = CASE WHEN ? THEN coalesce(refunded_at, ?) END, refund_notified_at = ?
     WHERE id = ? AND (refund_notified_at IS NULL OR refund_notified_at < ?)`,
    Number(refunded),
    now,
    signedAt,
    transaction.purchaseId,
    signedAt,
  )
}
