// アプリに返す品、カプセル、機械の形。返すのはここに書く項目だけ
import { rates } from './rules.ts'

/** 保存している日時（…Z）を、返す形（…+00:00）にする */
export const stamp = (at: string) => at.replace('Z', '+00:00')

/**
 * 機械の品の全部を、定番、シークレットの順に返す。
 * 持っていないシークレットの名前は、作った本人のほかには返さない。影を描くので設計図は返す
 */
export function machineItems(sql: SqlStorage, viewer: string, setId: string) {
  const rows = sql
    .exec<{
      id: string
      machineName: string
      creator_id: string | null
      name: string
      recipe: string
      words: string | null
      secret: number
      owned: number
      offered: number
      wanted: number
    }>(
      `SELECT i.id, s.name AS machineName, s.creator_id, i.name, i.recipe, i.words, i.secret,
         (SELECT count(*) FROM capsules c
          WHERE c.owner_id = ? AND c.item_id = i.id AND c.opened_at IS NOT NULL) AS owned,
         (SELECT count(*) FROM capsules c JOIN trades t ON t.capsule_id = c.id AND t.completed_at IS NULL
          WHERE c.owner_id = ? AND c.item_id = i.id AND c.opened_at IS NOT NULL) AS offered,
         EXISTS (SELECT 1 FROM wants w WHERE w.user_id = ? AND w.item_id = i.id) AS wanted
       FROM items i JOIN sets s ON s.id = i.set_id
       WHERE i.set_id = ? ORDER BY i.secret, i.position`,
      viewer,
      viewer,
      viewer,
      setId,
    )
    .toArray()
    .map((row) => ({ ...row, secret: Boolean(row.secret) }))
  const rate = rates(rows)
  return rows.map((row, index) => {
    const mine = row.creator_id === viewer
    return {
      id: row.id,
      machineId: setId,
      machineName: row.machineName,
      name: !row.secret || row.owned > 0 || mine ? row.name : null,
      recipe: JSON.parse(row.recipe) as unknown,
      words: mine ? row.words : null,
      secret: row.secret,
      rate: rate[index],
      owned: row.owned,
      offered: row.offered,
      wanted: Boolean(row.wanted),
    }
  })
}

/** 品を1つずつ読む。同じ機械は、1つの依頼の中で1回だけ読む */
export function itemReader(sql: SqlStorage, viewer: string) {
  const machines = new Map<string, ReturnType<typeof machineItems>>()
  const ofMachine = (setId: string) => {
    const items = machines.get(setId) ?? machineItems(sql, viewer, setId)
    machines.set(setId, items)
    return items
  }
  const item = (itemId: string) => {
    const { set_id } = sql.exec<{ set_id: string }>('SELECT set_id FROM items WHERE id = ?', itemId).one()
    return ofMachine(set_id).find(({ id }) => id === itemId)!
  }
  return { ofMachine, item }
}

export const itemJson = (sql: SqlStorage, viewer: string, itemId: string) => itemReader(sql, viewer).item(itemId)

/** 中身の分からない、開ける前の姿 */
export function capsules(sql: SqlStorage, where: string, ...values: string[]) {
  return sql
    .exec<{ id: string; machineId: string; machineName: string; color: string; createdAt: string }>(
      `SELECT c.id, s.id AS machineId, s.name AS machineName, s.capsule_color AS color, c.created_at AS createdAt
       FROM capsules c JOIN items i ON i.id = c.item_id JOIN sets s ON s.id = i.set_id
       WHERE ${where}`,
      ...values,
    )
    .toArray()
    .map((row) => ({ ...row, createdAt: stamp(row.createdAt) }))
}

/**
 * 作っている途中の回は、この日時より後に始めた物。途中で止まった回は、2分で数えなくなる。
 * AI の答えは45秒で打ち切るので、作っている途中の回はこれより短い
 */
export const runningSince = (now: string) => new Date(Date.parse(now) - 2 * 60_000).toISOString()

/** 言葉から作れる残りの回数 */
export function makesLeft(sql: SqlStorage, setId: string, now: string) {
  return sql
    .exec<{ left: number }>(
      `SELECT s.make_limit - (
         SELECT count(*) FROM makes m WHERE m.set_id = s.id AND (m.done_at IS NOT NULL OR m.created_at > ?)
       ) AS left
       FROM sets s WHERE s.id = ?`,
      runningSince(now),
      setId,
    )
    .one().left
}
