// 残高、月の枠、収益、無料の回数。now は依頼を受けた日時で、1つの依頼の中では同じ値を使う
import { jstDate } from './rules.ts'

const value = (sql: SqlStorage, query: string, ...values: string[]) =>
  sql.exec<{ value: number }>(query, ...values).one().value

/** 返金されていない支払い済みと運営の付与から、有料の回転と機械の費用を引く */
export const coinBalance = (sql: SqlStorage, uid: string) =>
  value(
    sql,
    `SELECT
       (SELECT coalesce(sum(coins), 0) FROM purchases WHERE user_id = ? AND paid_at IS NOT NULL AND refunded_at IS NULL)
       + (SELECT coalesce(sum(coins), 0) FROM grants WHERE user_id = ?)
       - (SELECT count(*) FROM capsules WHERE pulled_by = ? AND free_on IS NULL)
       - (SELECT coalesce(sum(paid_coins), 0) FROM sets WHERE creator_id = ?) AS value`,
    uid,
    uid,
    uid,
    uid,
  )

/** Sandbox の購入と運営の付与は実際のお金ではないので、受けた利用者は収益を生まない */
export const sandboxUser = (sql: SqlStorage, uid: string) =>
  Boolean(
    value(
      sql,
      `SELECT EXISTS (SELECT 1 FROM purchases WHERE user_id = ? AND sandbox = 1 AND paid_at IS NOT NULL)
         OR EXISTS (SELECT 1 FROM grants WHERE user_id = ?) AS value`,
      uid,
      uid,
    ),
  )

/**
 * 月の枠の残り。今月（日本の日付）支払いが済んだ物と、始めて24時間以内の未払いを今月の分として数える。
 * ある月の支払いが1万円を超えた分は次の月の枠から引き、引き切れなければその次の月へ回す
 */
export function coinYenLeft(sql: SqlStorage, uid: string, now: string) {
  const dayAgo = new Date(Date.parse(now) - 86_400_000).toISOString()
  /** 日本の日付の月を、続き番号にする */
  const month = (at: string) => {
    const [year, month] = jstDate(at).split('-').map(Number)
    return year * 12 + month
  }
  const counted = sql
    .exec<{ at: string; coins: number }>(
      `SELECT coalesce(paid_at, ?) AS at, coins FROM purchases
       WHERE user_id = ? AND (paid_at IS NOT NULL OR created_at > ?)`,
      now,
      uid,
      dayAgo,
    )
    .toArray()
    .map(({ at, coins }) => ({ month: month(at), coins }))
    .sort((a, b) => a.month - b.month)
  // used は、その月の枠を使っている枚数。次の月へは、枠の100枚を超えた分が残る
  let used = 0
  let last = 0
  for (const purchase of [...counted, { month: month(now), coins: 0 }]) {
    used = Math.max(used - 100 * (purchase.month - last), 0) + purchase.coins
    last = purchase.month
  }
  return Math.max(10000 - 100 * used, 0)
}

/**
 * 作った機械の収益。返金で残高がマイナスになった人の回転は、その人の収益のある回転を新しい順にマイナスの枚数だけ数えない。
 * README の「振り込み」の SQL も同じ数え方をする
 */
export function earnedYen(sql: SqlStorage, uid: string) {
  // 読む行を増やさないように、回した人ごとの合計は SQL でまとめずに足す
  const rolls = sql
    .exec<{ player: string | null; yen: number }>(
      `SELECT c.pulled_by AS player, c.creator_yen AS yen
       FROM sets s JOIN items i ON i.set_id = s.id JOIN capsules c ON c.item_id = i.id
       WHERE s.creator_id = ? AND c.creator_yen > 0`,
      uid,
    )
    .toArray()
  const players = new Map<string | null, number>()
  for (const { player, yen } of rolls) players.set(player, (players.get(player) ?? 0) + yen)
  let total = 0
  for (const [player, yen] of players) {
    total += yen
    // 残高がマイナスになるのは返金の時だけ。読む行を抑えるために、返金の無い人は残高を読まない
    const { refunded } = sql
      .exec<{ refunded: number }>(
        'SELECT EXISTS (SELECT 1 FROM purchases WHERE user_id = ? AND refunded_at IS NOT NULL) AS refunded',
        player,
      )
      .one()
    if (!refunded) continue
    total -= sql
      .exec<{ value: number }>(
        `SELECT coalesce(sum(c.creator_yen), 0) AS value
         FROM (
           SELECT item_id, creator_yen FROM capsules WHERE pulled_by = ? AND creator_yen > 0
           ORDER BY created_at DESC, id DESC LIMIT ?
         ) c JOIN items i ON i.id = c.item_id JOIN sets s ON s.id = i.set_id
         WHERE s.creator_id = ?`,
        player,
        Math.max(-coinBalance(sql, player!), 0),
        uid,
      )
      .one().value
  }
  return total
}

/** まだ申請していない額。申請の後の返金で、負になることがある */
export const payableYen = (sql: SqlStorage, uid: string, earned = earnedYen(sql, uid)) =>
  earned - value(sql, 'SELECT coalesce(sum(yen), 0) AS value FROM payouts WHERE user_id = ?', uid)

/**
 * きょうの無料のあと回数と、たまった日数（0〜7）。初めて回した日を1日目として、1日目は10回、2日目と3日目は5回、
 * 4日目から7日目は3回、8日目からは1回。回した日が7の倍数になる日は1回多い。
 * 回した日は、無料かコインで1回以上回した日本の日付。きょうの前後で回数が変わらないように、きょうを含めて数える
 */
export function freeState(sql: SqlStorage, uid: string, now: string) {
  const today = jstDate(now)
  const { past, first, rolled, used } = sql
    .exec<{ past: number; first: string | null; rolled: number; used: number }>(
      `SELECT
         count(DISTINCT CASE WHEN date(created_at, '+9 hours') < ? THEN date(created_at, '+9 hours') END) AS past,
         min(date(created_at, '+9 hours')) AS first,
         coalesce(max(date(created_at, '+9 hours') = ?), 0) AS rolled,
         count(CASE WHEN free_on = ? THEN 1 END) AS used
       FROM capsules WHERE pulled_by = ?`,
      today,
      today,
      today,
      uid,
    )
    .one()
  /** 初めて回した日を1日目とした、きょうの番号 */
  const day = (Date.parse(today) - Date.parse(first ?? today)) / 86_400_000 + 1
  const bonus = (past + 1) % 7 === 0
  const allowance = (day === 1 ? 10 : day <= 3 ? 5 : day <= 7 ? 3 : 1) + Number(bonus)
  return { freeRolls: Math.max(allowance - used, 0), stamps: bonus ? 7 : (past + rolled) % 7 }
}
