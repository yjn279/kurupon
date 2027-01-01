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

/** 月の枠には、今月（日本の日付）支払いが済んだ物と、始めて24時間以内の未払いを数える */
export function coinYenLeft(sql: SqlStorage, uid: string, now: string) {
  const dayAgo = new Date(Date.parse(now) - 86_400_000).toISOString()
  return value(
    sql,
    `SELECT max(10000 - 100 * coalesce(sum(coins), 0), 0) AS value FROM purchases
     WHERE user_id = ? AND CASE WHEN paid_at IS NULL THEN created_at > ?
       ELSE substr(date(paid_at, '+9 hours'), 1, 7) = ? END`,
    uid,
    dayAgo,
    jstDate(now).slice(0, 7),
  )
}

export const earnedYen = (sql: SqlStorage, uid: string) =>
  value(
    sql,
    `SELECT coalesce(sum(c.creator_yen), 0) AS value
     FROM sets s JOIN items i ON i.set_id = s.id JOIN capsules c ON c.item_id = i.id
     WHERE s.creator_id = ?`,
    uid,
  )

/** まだ申請していない額 */
export const payableYen = (sql: SqlStorage, uid: string) =>
  earnedYen(sql, uid) - value(sql, 'SELECT coalesce(sum(yen), 0) AS value FROM payouts WHERE user_id = ?', uid)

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
