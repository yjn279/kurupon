// 残高と回数を見て、回して、開ける
import { uuid } from '../args.ts'
import { ApiError } from '../errors.ts'
import { coinBalance, coinYenLeft, earnedYen, freeState, payableYen, sandboxUser } from '../money.ts'
import { draw, jstDate } from '../rules.ts'
import { capsules, itemJson } from '../views.ts'
import type { Rpc } from './index.ts'

export const play: Record<string, Rpc> = {
  my_state: ({ sql, user, now }) => {
    const earned = earnedYen(sql, user.id)
    return {
      anonymous: user.anonymous,
      coins: coinBalance(sql, user.id),
      coinYenLeft: coinYenLeft(sql, user.id, now),
      earnedYen: earned,
      payableYen: payableYen(sql, user.id, earned),
      ...freeState(sql, user.id, now),
    }
  },

  // 番号はアプリが決める。同じ利用者が同じ番号で送り直すと、何も使わずに最初の結果を返す（ほかの引数は読まない）
  roll: ({ sql, user, now }, args) => {
    const id = uuid(args.id)
    const machineId = uuid(args.machine_id)
    const { pay } = args
    if (pay !== 'free' && pay !== 'coin') throw new ApiError('invalid_pay')
    if (pay === 'coin' && user.anonymous) throw new ApiError('sign_in_required')

    const [sent] = sql.exec<{ pulled_by: string | null }>('SELECT pulled_by FROM capsules WHERE id = ?', id).toArray()
    if (sent) {
      if (sent.pulled_by !== user.id) throw new ApiError('machine_unavailable')
      return capsules(sql, 'c.id = ?', id)[0]
    }

    const [machine] = sql
      .exec<{ creator_id: string | null }>("SELECT creator_id FROM sets WHERE id = ? AND status = 'live'", machineId)
      .toArray()
    if (!machine) throw new ApiError('machine_unavailable')

    let freeOn: string | null = null
    let freeNo: number | null = null
    let yen = 0
    if (pay === 'free') {
      if (!freeState(sql, user.id, now).freeRolls) throw new ApiError('free_roll_used')
      freeOn = jstDate(now)
      freeNo = sql
        .exec<{ no: number }>(
          'SELECT coalesce(max(free_no), 0) + 1 AS no FROM capsules WHERE pulled_by = ? AND free_on = ?',
          user.id,
          freeOn,
        )
        .one().no
    } else {
      if (coinBalance(sql, user.id) < 1) throw new ApiError('not_enough_coins')
      if (machine.creator_id !== null && !sandboxUser(sql, user.id)) yen = 40
    }

    const items = sql
      .exec<{ id: string; secret: number }>('SELECT id, secret FROM items WHERE set_id = ?', machineId)
      .toArray()
      .map((item) => ({ id: item.id, secret: Boolean(item.secret) }))
    sql.exec(
      `INSERT INTO capsules (id, item_id, owner_id, pulled_by, free_on, free_no, creator_yen, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      draw(items).id,
      user.id,
      user.id,
      freeOn,
      freeNo,
      yen,
      now,
    )
    return capsules(sql, 'c.id = ?', id)[0]
  },

  list_capsules: ({ sql, user }) =>
    capsules(sql, 'c.owner_id = ? AND c.opened_at IS NULL ORDER BY c.created_at DESC, c.id', user.id),

  open_capsule: ({ sql, user, now }, args) => {
    const [opened] = sql
      .exec<{ item_id: string }>(
        'UPDATE capsules SET opened_at = coalesce(opened_at, ?) WHERE id = ? AND owner_id = ? RETURNING item_id',
        now,
        uuid(args.capsule_id),
        user.id,
      )
      .toArray()
    if (!opened) throw new ApiError('not_owned')
    return itemJson(sql, user.id, opened.item_id)
  },
}
