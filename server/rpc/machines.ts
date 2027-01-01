// 機械の一覧と1台、品の「ほしい」、通報とブロック
import { boolean, invalid, object, uuid } from '../args.ts'
import { ApiError } from '../errors.ts'
import { machineItems, makesLeft, stamp } from '../views.ts'
import type { Rpc } from './index.ts'

const PAGE = 24

/** 見る人（値は1つ）がブロックした人の機械でない。運営の機械はブロックできない */
const UNBLOCKED = 'NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = ? AND b.creator_id = s.creator_id)'
/** 見る人（値は1つ）が、この機械のカプセルを持つ */
const HELD =
  'EXISTS (SELECT 1 FROM items i JOIN capsules c ON c.item_id = i.id WHERE i.set_id = s.id AND c.owner_id = ?)'

/**
 * where に当たる機械のうち、見る人に見える物の中身。見えるのは、自分の、並んでいてブロックしていない、
 * カプセルを持つ機械。theme、note、残りの回数は、作った本人にだけ返す
 */
function machines(sql: SqlStorage, viewer: string, now: string, where: string, ...values: string[]) {
  return sql
    .exec<{
      id: string
      name: string
      color: string
      capsuleColor: string
      shape: string
      theme: string | null
      creator_id: string | null
      status: string
      note: string | null
    }>(
      `SELECT s.id, s.name, s.color, s.capsule_color AS capsuleColor, s.shape, s.theme, s.creator_id, s.status, s.note
       FROM sets s
       WHERE ${where} AND (s.creator_id = ? OR (s.status = 'live' AND ${UNBLOCKED}) OR ${HELD})
       ORDER BY s.created_at DESC, s.id`,
      ...values,
      viewer,
      viewer,
      viewer,
    )
    .toArray()
    .map(({ creator_id, theme, status, note, ...set }) => {
      const mine = creator_id === viewer
      return {
        ...set,
        theme: mine ? theme : null,
        official: creator_id === null,
        mine,
        status,
        note: mine ? note : null,
        makesLeft: mine ? makesLeft(sql, set.id, now) : null,
        items: machineItems(sql, viewer, set.id),
      }
    })
}

/** 前の返事の next。日時は返した形だけを受け付け、保存の形にして比べる */
function cursor(value: unknown) {
  if (value === undefined || value === null) return null
  const { at, id } = object(value)
  if (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/.test(at)) throw invalid()
  return { at: at.replace('+00:00', 'Z'), id: uuid(id) }
}

/** 大分類か小分類の番号。省くと絞らない */
function labelId(value: unknown) {
  if (value === undefined || value === null) return null
  if (!Number.isSafeInteger(value)) throw invalid()
  return value as number
}

/** 通報とブロックができるのは、並んだことのある、いる他人の機械の作った人 */
function otherCreator(sql: SqlStorage, viewer: string, machineId: string) {
  const [machine] = sql
    .exec<{ creator_id: string }>(
      `SELECT s.creator_id FROM sets s JOIN users u ON u.id = s.creator_id
       WHERE s.id = ? AND s.status IN ('live', 'closed') AND s.creator_id <> ?`,
      machineId,
      viewer,
    )
    .toArray()
  if (!machine) throw new ApiError('machine_unavailable')
  return machine.creator_id
}

export const machineRpc: Record<string, Rpc> = {
  // 一覧に並ぶのは、並んでいる機械。ブロックした人の機械は、カプセルを持つ物だけが残り、ラベルの絞り込みと台数には出ない。
  // 最初の返事には、台数と、機械が1台以上あるラベルも入れる
  list_machines: ({ sql, user }, args) => {
    const label = labelId(args.label)
    const after = cursor(args.after)
    const conditions = ["s.status = 'live'"]
    const values: (string | number)[] = []
    if (label === null) {
      conditions.push(`(${UNBLOCKED} OR ${HELD})`)
      values.push(user.id, user.id)
    } else {
      conditions.push(
        UNBLOCKED,
        `EXISTS (SELECT 1 FROM set_labels x JOIN labels l ON l.id = x.label_id
           WHERE x.set_id = s.id AND ? IN (l.id, l.parent_id))`,
      )
      values.push(user.id, label)
    }
    // 続きは、作った日時と番号で決める。途中で機械が増えても、重ならない
    if (after) {
      conditions.push('s.created_at <= ? AND (s.created_at < ? OR s.id > ?)')
      values.push(after.at, after.at, after.id)
    }
    const found = sql
      .exec<{ id: string; name: string; color: string; capsuleColor: string; shape: string; created_at: string }>(
        `SELECT s.id, s.name, s.color, s.capsule_color AS capsuleColor, s.shape, s.created_at FROM sets s
         WHERE ${conditions.join(' AND ')}
         ORDER BY s.created_at DESC, s.id LIMIT ${PAGE + 1}`,
        ...values,
      )
      .toArray()
    const page = found.slice(0, PAGE)
    const last = page.at(-1)
    const answer = {
      machines: page.map(({ created_at: _, ...card }) => {
        // 窓に載せる品
        const [sample] = sql
          .exec<{ recipe: string }>('SELECT recipe FROM items WHERE set_id = ? ORDER BY secret, position LIMIT 1', card.id)
          .toArray()
        return { ...card, sample: sample ? (JSON.parse(sample.recipe) as unknown) : null }
      }),
      next: found.length > PAGE ? { at: stamp(last!.created_at), id: last!.id } : null,
    }
    if (after) return answer

    return {
      ...answer,
      total: sql
        .exec<{ total: number }>(`SELECT count(*) AS total FROM sets s WHERE s.status = 'live' AND ${UNBLOCKED}`, user.id)
        .one().total,
      labels: sql
        .exec(
          `SELECT l.id, l.parent_id AS parent, l.name, count(DISTINCT s.id) AS machines
           FROM set_labels x
           JOIN sets s ON s.id = x.set_id
           JOIN labels small ON small.id = x.label_id
           JOIN labels l ON l.id IN (small.id, small.parent_id)
           WHERE s.status = 'live' AND ${UNBLOCKED}
           GROUP BY l.id
           ORDER BY l.position, l.id`,
          user.id,
        )
        .toArray(),
    }
  },

  get_machine: ({ sql, user, now }, args) => machines(sql, user.id, now, 's.id = ?', uuid(args.machine_id))[0] ?? null,

  // 自分の機械、カプセルか「ほしい」品がある機械、一覧の新しい24台、いちばん新しい運営の1台
  my_machines: ({ sql, user, now }) =>
    machines(
      sql,
      user.id,
      now,
      `s.id IN (
         SELECT id FROM sets WHERE creator_id = ?
         UNION SELECT i.set_id FROM capsules c JOIN items i ON i.id = c.item_id WHERE c.owner_id = ?
         UNION SELECT i.set_id FROM wants w JOIN items i ON i.id = w.item_id WHERE w.user_id = ?
         UNION SELECT id FROM (
           SELECT s.id FROM sets s WHERE s.status = 'live' AND ${UNBLOCKED}
           ORDER BY s.created_at DESC, s.id LIMIT ${PAGE})
         UNION SELECT id FROM (
           SELECT id FROM sets WHERE status = 'live' AND creator_id IS NULL ORDER BY created_at DESC, id LIMIT 1)
       )`,
      user.id,
      user.id,
      user.id,
      user.id,
    ),

  // 登録なしでも付けられる。送り直しても同じ結果になる
  set_want: ({ sql, user }, args) => {
    const itemId = uuid(args.item_id)
    if (!boolean(args.wanted))
      return void sql.exec('DELETE FROM wants WHERE user_id = ? AND item_id = ?', user.id, itemId)
    if (!sql.exec('SELECT 1 FROM items WHERE id = ?', itemId).toArray().length) throw new ApiError('machine_unavailable')
    sql.exec('INSERT INTO wants (user_id, item_id) VALUES (?, ?) ON CONFLICT DO NOTHING', user.id, itemId)
  },

  report_machine: ({ sql, user }, args) => {
    const machineId = uuid(args.machine_id)
    otherCreator(sql, user.id, machineId)
    sql.exec('INSERT INTO reports (set_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', machineId, user.id)
  },

  // 募集の取り消しと友だちの解除は、表のトリガーが同じ取引で行う
  block_creator: ({ sql, user }, args) => {
    const creator = otherCreator(sql, user.id, uuid(args.machine_id))
    sql.exec('INSERT INTO blocks (user_id, creator_id) VALUES (?, ?) ON CONFLICT DO NOTHING', user.id, creator)
  },
}
