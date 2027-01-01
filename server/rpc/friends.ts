// 呼び名と友だち。合言葉を互いに入れ合うと友だちになる。ほかの利用者は公開用の番号で指し、利用者の番号は返さない
import { registered } from '../auth.ts'
import { invalid, uuid } from '../args.ts'
import { ApiError } from '../errors.ts'
import { areFriends, blockedBetween, chooseWords, ensureProfile, nickname, profile } from '../profiles.ts'
import { itemReader } from '../views.ts'
import type { Rpc } from './index.ts'

/** 呼び名の言葉の番号 */
function word(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 23) throw invalid()
  return value
}

/** 公開用の番号が指す利用者 */
function userOf(sql: SqlStorage, publicId: string) {
  const [row] = sql.exec<{ user_id: string }>('SELECT user_id FROM profiles WHERE public_id = ?', publicId).toArray()
  return row?.user_id
}

export const friendRpc: Record<string, Rpc> = {
  my_profile: ({ sql, user }) => {
    registered(user)
    ensureProfile(sql, user.id)
    return profile(sql, user.id)
  },

  set_nickname: ({ sql, user }, args) => {
    const first = word(args.first)
    const second = word(args.second)
    registered(user)
    ensureProfile(sql, user.id)
    chooseWords(sql, user.id, first, second)
    return profile(sql, user.id)
  },

  // 無い合言葉、自分の合言葉、ブロックした相手の合言葉は、同じ返事にする
  add_friend: ({ sql, user, now }, args) => {
    const { code } = args
    if (typeof code !== 'string') throw invalid()
    registered(user)
    ensureProfile(sql, user.id)
    const [other] = sql
      .exec<{ user_id: string }>('SELECT user_id FROM profiles WHERE code = ?', code.toUpperCase())
      .toArray()
    if (!other || other.user_id === user.id || blockedBetween(sql, user.id, other.user_id))
      throw new ApiError('code_unavailable')
    sql.exec(
      'INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      user.id,
      other.user_id,
      now,
    )
    return { friend: areFriends(sql, user.id, other.user_id) }
  },

  // 自分が合言葉を入れた相手。friend でない相手は、こちらを入れるのを待っている
  list_friends: ({ sql, user }) =>
    sql
      .exec<{ id: string; friend_id: string }>(
        `SELECT p.public_id AS id, f.friend_id FROM friendships f JOIN profiles p ON p.user_id = f.friend_id
         WHERE f.user_id = ? ORDER BY f.created_at, p.public_id`,
        user.id,
      )
      .toArray()
      .map(({ id, friend_id }) => ({
        id,
        nickname: nickname(sql, friend_id),
        friend: areFriends(sql, user.id, friend_id),
      })),

  // 友だちが開けて持っている品を、機械ごとに返す。品の見え方は、見る人の持ち物で決まる。
  // 下げた機械と、見る人がブロックした人の機械は返さない
  friend_shelf: ({ sql, user }, args) => {
    const id = uuid(args.id)
    registered(user)
    const friend = userOf(sql, id)
    if (!friend || !areFriends(sql, user.id, friend)) throw new ApiError('friend_unavailable')
    const held = sql
      .exec<{ id: string; name: string; itemId: string }>(
        `SELECT s.id, s.name, i.id AS itemId FROM capsules c JOIN items i ON i.id = c.item_id JOIN sets s ON s.id = i.set_id
         WHERE c.owner_id = ? AND c.opened_at IS NOT NULL AND s.status = 'live'
           AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = ? AND b.creator_id = s.creator_id)
         ORDER BY s.created_at DESC, s.id`,
        friend,
        user.id,
      )
      .toArray()
    const items = itemReader(sql, user.id)
    const ids = new Set(held.map(({ itemId }) => itemId))
    const machines = new Map(held.map(({ id, name }) => [id, name]))
    return {
      id,
      nickname: nickname(sql, friend),
      machines: [...machines].map(([machineId, name]) => ({
        id: machineId,
        name,
        items: items.ofMachine(machineId).filter((item) => ids.has(item.id)),
      })),
    }
  },

  // やめると、両方の一覧から消える。自分が合言葉を入れていない相手には、何もしない
  remove_friend: ({ sql, user }, args) => {
    const id = uuid(args.id)
    registered(user)
    const other = userOf(sql, id)
    if (!other) return
    const [entered] = sql
      .exec('SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?', user.id, other)
      .toArray()
    if (!entered) return
    sql.exec(
      'DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
      user.id,
      other,
      other,
      user.id,
    )
  },

  // 相手が先にやめていても、ブロックできる。募集の取り消しと友だちの解除は、表のトリガーが同じ取引で行う
  block_friend: ({ sql, user }, args) => {
    const id = uuid(args.id)
    registered(user)
    const other = userOf(sql, id)
    if (!other || other === user.id) throw new ApiError('friend_unavailable')
    sql.exec('INSERT INTO blocks (user_id, creator_id) VALUES (?, ?) ON CONFLICT DO NOTHING', user.id, other)
  },
}
