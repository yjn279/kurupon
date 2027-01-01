// コインの購入を始めて、取り消す。支払いの反映は server/purchases.ts
import { invalid, uuid } from '../args.ts'
import { ApiError } from '../errors.ts'
import { coinYenLeft } from '../money.ts'
import type { Rpc } from './index.ts'

export const purchaseRpc: Record<string, Rpc> = {
  // 返す番号は appAccountToken として Apple の取引に入る
  start_purchase: ({ sql, user, now }, { coins }) => {
    if (user.anonymous) throw new ApiError('sign_in_required')
    if (coins !== 1 && coins !== 10) throw invalid()
    if (coinYenLeft(sql, user.id, now) < 100 * coins) throw new ApiError('monthly_limit')
    const id = crypto.randomUUID()
    sql.exec('INSERT INTO purchases (id, user_id, coins, created_at) VALUES (?, ?, ?, ?)', id, user.id, coins, now)
    return id
  },

  // 取り消せるのは本人の未払いだけ
  cancel_purchase: ({ sql, user }, args) => {
    if (user.anonymous) throw new ApiError('sign_in_required')
    sql.exec('DELETE FROM purchases WHERE id = ? AND user_id = ? AND paid_at IS NULL', uuid(args.id), user.id)
  },
}
