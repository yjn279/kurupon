// 交換の募集。品の持ち主の入れ替えは、1つの取引で行う。
// 出す、応じる、取り消す、見たことにするは、返事が届かず送り直しても、1回分だけ起きて同じ結果を返す
import { registered } from '../auth.ts'
import { uuid } from '../args.ts'
import { ApiError } from '../errors.ts'
import { blockedBetween, ensureProfile, nickname } from '../profiles.ts'
import { itemJson, itemReader } from '../views.ts'
import type { Rpc } from './index.ts'

const unavailable = () => new ApiError('trade_unavailable')

/** 交換に使える1個（値は利用者）。開けて持っていて、まだ出していない物。品は item の式が指す */
const spare = (item: string) =>
  `FROM capsules h WHERE h.owner_id = ? AND h.item_id = ${item} AND h.opened_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM trades o WHERE o.capsule_id = h.id AND o.completed_at IS NULL)`

function spareCapsule(sql: SqlStorage, uid: string, itemId: string) {
  const [capsule] = sql
    .exec<{ id: string }>(`SELECT h.id ${spare('?')} ORDER BY h.created_at, h.id LIMIT 1`, uid, itemId)
    .toArray()
  return capsule?.id
}

/** 交換できるのは、並んでいる機械の品。ほかは undefined */
function tradable(sql: SqlStorage, itemId: string) {
  const [item] = sql
    .exec<{ secret: number; creator_id: string | null }>(
      `SELECT i.secret, s.creator_id FROM items i JOIN sets s ON s.id = i.set_id
       WHERE i.id = ? AND s.status = 'live'`,
      itemId,
    )
    .toArray()
  return item
}

export const tradeRpc: Record<string, Rpc> = {
  // 自分の募集は、取り消せるように全部返す。成立した物も、見たことにするまで返す。
  // ほかの人の募集は、応じられる、出る品がほしい物、渡す品を2個以上持っている、新しい、の順に100件まで。
  // 下げた機械の品を含む物、ブロックした人の品を含む物、ブロックした人とされた人の物は返さない
  list_trades: ({ sql, user }) => {
    const items = itemReader(sql, user.id)
    return sql
      .exec<{
        id: string
        give: string
        want: string
        mine: number
        done: number
        canAccept: number
        seller: string | null
      }>(
        `SELECT * FROM (
           SELECT t.id, t.created_at, c.item_id AS give, t.want_item_id AS want, 1 AS mine,
             t.completed_at IS NOT NULL AS done, 0 AS canAccept, 0 AS liked, 0 AS surplus, NULL AS seller
           FROM trades t JOIN capsules c ON c.id = t.capsule_id
           WHERE t.offered_by = ? AND (t.completed_at IS NULL OR t.seen_at IS NULL)
           UNION ALL
           SELECT * FROM (
             SELECT t.id, t.created_at, c.item_id, t.want_item_id, 0, 0,
               EXISTS (SELECT 1 ${spare('t.want_item_id')}) AS canAccept,
               EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ? AND w.item_id = c.item_id) AS liked,
               (SELECT count(*) FROM capsules h
                WHERE h.owner_id = ? AND h.item_id = t.want_item_id AND h.opened_at IS NOT NULL) > 1 AS surplus,
               t.offered_by
             FROM trades t
             JOIN capsules c ON c.id = t.capsule_id
             JOIN items give ON give.id = c.item_id
             JOIN sets given ON given.id = give.set_id AND given.status = 'live'
             JOIN items want ON want.id = t.want_item_id
             JOIN sets wanted ON wanted.id = want.set_id AND wanted.status = 'live'
             WHERE t.completed_at IS NULL AND t.offered_by <> ?
               AND NOT EXISTS (
                 SELECT 1 FROM blocks b
                 WHERE (b.user_id = ? AND b.creator_id IN (t.offered_by, given.creator_id, wanted.creator_id))
                   OR (b.user_id = t.offered_by AND b.creator_id = ?)
               )
             ORDER BY canAccept DESC, liked DESC, surplus DESC, t.created_at DESC, t.id
             LIMIT 100
           )
         )
         ORDER BY canAccept DESC, liked DESC, surplus DESC, created_at DESC, id`,
        user.id,
        user.id,
        user.id,
        user.id,
        user.id,
        user.id,
        user.id,
      )
      .toArray()
      .map(({ id, give, want, mine, done, canAccept, seller }) => ({
        id,
        mine: Boolean(mine),
        give: items.item(give),
        want: items.item(want),
        done: Boolean(done),
        canAccept: Boolean(canAccept),
        nickname: seller === null ? null : nickname(sql, seller),
      }))
  },

  // シークレットはシークレットと、定番は定番と交換する。募集を出す人には、呼び名がある
  offer_trade: ({ sql, user, now }, args) => {
    const id = uuid(args.id)
    const giveId = uuid(args.give_item_id)
    const wantId = uuid(args.want_item_id)
    registered(user)
    const [sent] = sql.exec<{ offered_by: string | null }>('SELECT offered_by FROM trades WHERE id = ?', id).toArray()
    if (sent) {
      if (sent.offered_by !== user.id) throw unavailable()
      return
    }
    const capsule = spareCapsule(sql, user.id, giveId)
    if (!capsule) throw new ApiError('not_owned')
    const give = tradable(sql, giveId)
    const want = tradable(sql, wantId)
    if (giveId === wantId || !give || !want || give.secret !== want.secret) throw unavailable()
    const [blocked] = sql
      .exec('SELECT 1 FROM blocks WHERE user_id = ? AND creator_id IN (?, ?)', user.id, give.creator_id, want.creator_id)
      .toArray()
    if (blocked) throw new ApiError('trade_blocked')
    ensureProfile(sql, user.id)
    sql.exec(
      'INSERT INTO trades (id, capsule_id, want_item_id, offered_by, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      capsule,
      wantId,
      user.id,
      now,
    )
  },

  // give_item_id と want_item_id は、応じる人が一覧で見た募集の give と want。募集の番号は出す側が決め、
  // 取り消した番号で出し直せるので、今の品と違えば応じない。
  // 受け取った品を返す。持っていなかったシークレットの名前は、手元に来て初めて読めるため
  accept_trade: ({ sql, user, now }, args) => {
    const id = uuid(args.id)
    const giveId = uuid(args.give_item_id)
    const wantId = uuid(args.want_item_id)
    registered(user)
    const [sent] = sql.exec('SELECT 1 FROM trades WHERE id = ? AND accepted_by = ?', id, user.id).toArray()
    if (!sent) {
      const [offer] = sql
        .exec<{ capsule_id: string; want: string; give: string; offered_by: string }>(
          `SELECT t.capsule_id, t.want_item_id AS want, c.item_id AS give, t.offered_by
           FROM trades t JOIN capsules c ON c.id = t.capsule_id WHERE t.id = ? AND t.completed_at IS NULL`,
          id,
        )
        .toArray()
      if (
        !offer ||
        offer.give !== giveId ||
        offer.want !== wantId ||
        offer.offered_by === user.id ||
        blockedBetween(sql, user.id, offer.offered_by) ||
        !tradable(sql, offer.give) ||
        !tradable(sql, offer.want)
      )
        throw unavailable()
      const capsule = spareCapsule(sql, user.id, offer.want)
      if (!capsule) throw new ApiError('not_owned')
      sql.exec('UPDATE capsules SET owner_id = ? WHERE id = ?', offer.offered_by, capsule)
      sql.exec('UPDATE capsules SET owner_id = ? WHERE id = ?', user.id, offer.capsule_id)
      sql.exec('UPDATE trades SET completed_at = ?, accepted_by = ? WHERE id = ?', now, user.id, id)
    }
    const { item_id } = sql
      .exec<{ item_id: string }>(
        'SELECT c.item_id FROM trades t JOIN capsules c ON c.id = t.capsule_id WHERE t.id = ?',
        id,
      )
      .one()
    return itemJson(sql, user.id, item_id)
  },

  // 成立した物と、ほかの人の募集は取り消せない。無い番号は、取り消し済みとして成功する
  cancel_trade: ({ sql, user }, args) => {
    const id = uuid(args.id)
    registered(user)
    sql.exec('DELETE FROM trades WHERE id = ? AND offered_by = ? AND completed_at IS NULL', id, user.id)
    if (sql.exec('SELECT 1 FROM trades WHERE id = ?', id).toArray().length) throw unavailable()
  },

  see_trade: ({ sql, user, now }, args) => {
    const id = uuid(args.id)
    registered(user)
    const seen = sql
      .exec(
        `UPDATE trades SET seen_at = coalesce(seen_at, ?)
         WHERE id = ? AND offered_by = ? AND completed_at IS NOT NULL RETURNING id`,
        now,
        id,
        user.id,
      )
      .toArray()
    if (!seen.length) throw unavailable()
  },
}
