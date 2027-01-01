// 機械を作り始めて、直して、審査に出す。作った機械の収益を申請する
import { invalid, uuid } from '../args.ts'
import { registered } from '../auth.ts'
import { ApiError } from '../errors.ts'
import { coinBalance, payableYen } from '../money.ts'
import { isMaking, lockEditableSet } from '../sets.ts'
import type { Rpc } from './index.ts'

/** 機械を作る費用。1台目から毎回かかる */
const SET_COST = 3
const SHAPES = ['box', 'dome', 'gable', 'ears']

const invalidSet = () => new ApiError('invalid_set')

/** 1〜20字。字数はコードポイントで数える */
function name(value: unknown) {
  if (typeof value !== 'string' || !value || [...value].length > 20) throw invalidSet()
  return value
}

/** 機械の名前、色、カプセルの色、屋根の形 */
function look(machineName: unknown, color: unknown, capsuleColor: unknown, shape: unknown) {
  const hex = (value: unknown) => {
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw invalidSet()
    return value
  }
  if (typeof shape !== 'string' || !SHAPES.includes(shape)) throw invalidSet()
  return [name(machineName), hex(color), hex(capsuleColor), shape] as const
}

/** 下書きの品。番号は、この機械の品で、重ならない */
function draftItems(value: unknown, own: Set<string>) {
  if (!Array.isArray(value)) throw invalidSet()
  const items = value.map((item: unknown) => {
    const { id, name: itemName, secret } = Object(item) as Record<string, unknown>
    const key = typeof id === 'string' ? id.toLowerCase() : ''
    if (!own.has(key) || typeof secret !== 'boolean') throw invalidSet()
    return { id: key, name: name(itemName), secret }
  })
  if (new Set(items.map(({ id }) => id)).size !== items.length) throw invalidSet()
  return items
}

export const creator: Record<string, Rpc> = {
  // 番号はアプリが決める。同じ利用者が同じ番号で送り直すと、何も使わない
  start_set: ({ sql, user, now }, args) => {
    const id = uuid(args.id)
    registered(user)
    const [sent] = sql.exec<{ creator_id: string | null }>('SELECT creator_id FROM sets WHERE id = ?', id).toArray()
    if (sent) {
      if (sent.creator_id !== user.id) throw invalidSet()
      return
    }
    const values = look(args.name, args.color, args.capsule_color, args.shape)
    if (coinBalance(sql, user.id) < SET_COST) throw new ApiError('not_enough_coins')
    sql.exec(
      `INSERT INTO sets (id, creator_id, name, color, capsule_color, shape, paid_coins, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      user.id,
      ...values,
      SET_COST,
      now,
    )
  },

  // 受け取るのは名前、機械の色、カプセルの色、形、品の順番、品名、シークレットだけ。
  // 並べていない品は、並べた品の後ろに残る
  save_set: ({ sql, user }, args) => {
    const machineId = uuid(args.machine_id)
    registered(user)
    lockEditableSet(sql, user.id, machineId)
    const draft = Object(args.draft) as Record<string, unknown>
    const values = look(draft.name, draft.color, draft.capsuleColor, draft.shape)
    const old = sql
      .exec<{ id: string }>('SELECT id FROM items WHERE set_id = ? ORDER BY position', machineId)
      .toArray()
      .map(({ id }) => id)
    const items = draftItems(draft.items, new Set(old))

    sql.exec('UPDATE sets SET name = ?, color = ?, capsule_color = ?, shape = ? WHERE id = ?', ...values, machineId)
    for (const item of items)
      sql.exec('UPDATE items SET name = ?, secret = ? WHERE id = ?', item.name, Number(item.secret), item.id)
    // 番号が途中で重ならないように、全部を負の番号へ移してから振り直す
    sql.exec('UPDATE items SET position = -1 - position WHERE set_id = ?', machineId)
    const placed = items.map(({ id }) => id)
    const order = [...placed, ...old.filter((id) => !placed.includes(id))]
    for (const [index, id] of order.entries()) sql.exec('UPDATE items SET position = ? WHERE id = ?', index + 1, id)
  },

  remove_item: ({ sql, user }, args) => {
    const itemId = uuid(args.item_id)
    registered(user)
    const [item] = sql.exec<{ set_id: string }>('SELECT set_id FROM items WHERE id = ?', itemId).toArray()
    lockEditableSet(sql, user.id, item?.set_id ?? null)
    sql.exec('DELETE FROM items WHERE id = ?', itemId)
  },

  submit_set: ({ sql, user, now }, args) => {
    const machineId = uuid(args.machine_id)
    registered(user)
    lockEditableSet(sql, user.id, machineId)
    const { standards, secrets } = sql
      .exec<{ standards: number; secrets: number }>(
        `SELECT count(*) FILTER (WHERE secret = 0) AS standards, count(*) FILTER (WHERE secret = 1) AS secrets
         FROM items WHERE set_id = ?`,
        machineId,
      )
      .one()
    // 作っている途中の回があると、審査に出した後で中身が変わる
    if (isMaking(sql, machineId, now) || standards < 4 || standards > 8 || secrets > 2) throw invalidSet()

    // 品の小分類の多い順（同数はラベルの順）に3つまでを機械に付ける
    sql.exec('DELETE FROM set_labels WHERE set_id = ?', machineId)
    sql.exec(
      `INSERT INTO set_labels (set_id, label_id)
       SELECT ?, l.id FROM items i JOIN labels l ON l.id = i.label_id JOIN labels p ON p.id = l.parent_id
       WHERE i.set_id = ?
       GROUP BY l.id, p.id
       ORDER BY count(*) DESC, p.position, p.id, l.position, l.id
       LIMIT 3`,
      machineId,
      machineId,
    )
    sql.exec("UPDATE sets SET status = 'pending', note = NULL WHERE id = ?", machineId)
  },

  // 申請していない額の全部を申請して、その額を返す。同じ番号の送り直しは増やさず、最初に記録した額を返す
  request_payout: ({ sql, user, now }, args) => {
    const id = uuid(args.id)
    registered(user)
    const [sent] = sql
      .exec<{ user_id: string | null; yen: number }>('SELECT user_id, yen FROM payouts WHERE id = ?', id)
      .toArray()
    if (sent) {
      if (sent.user_id !== user.id) throw new ApiError('payout_too_small')
      return sent.yen
    }
    const { email } = args
    if (email === undefined || email === null) throw new ApiError('invalid_email')
    if (typeof email !== 'string') throw invalid()
    // 表の決まり（_%@_%）に通り、宛先にできる長さ
    if (!/.@./su.test(email) || email.length > 254) throw new ApiError('invalid_email')
    const amount = payableYen(sql, user.id)
    if (amount < 3000) throw new ApiError('payout_too_small')
    sql.exec('INSERT INTO payouts (id, user_id, yen, email, created_at) VALUES (?, ?, ?, ?, ?)', id, user.id, amount, email, now)
    return amount
  },
}
