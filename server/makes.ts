// 言葉から品を作り、テーマから題材を決める。AI を呼ぶ前に取引の中で1回分を押さえる。
// AI から答えが返った回は数え、返らなかった回は数えない。番号はアプリが決め、済んだ回と途中の回では AI を呼ばない
import Anthropic from '@anthropic-ai/sdk'
import { ask, askEdit, read, type Client, type Message } from './make.ts'
import { askPlan, readPlan } from './plan.ts'
import guide from './recipe/recipe.md'
import { isPhoto } from './recipe/request.ts'
import { uuid } from './args.ts'
import type { User } from './auth.ts'
import { requireEnv } from './env.ts'
import { ApiError } from './errors.ts'
import { isMaking, lockEditableSet } from './sets.ts'
import { itemJson, makesLeft, runningSince } from './views.ts'

const STATUS = {
  invalid_set: 400,
  make_limit: 400,
  make_running: 409,
  words_refused: 400,
  make_failed: 502,
  make_unusable: 502,
}

const refuse = (name: keyof typeof STATUS) => new ApiError(name, STATUS[name])

/** 鍵と送り先は、設定の値だけを使う */
export function aiClient(env: Env): Client {
  const { ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL } = requireEnv(env, 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL')
  return new Anthropic({ apiKey: ANTHROPIC_API_KEY, authToken: null, baseURL: ANTHROPIC_BASE_URL })
}

/** 答えを保存して、アプリに返す物を返す。1つの取引の中で呼ぶ */
type Save = (sql: SqlStorage, now: string) => unknown

/** 押さえた1回。read は、断られた答えなら null を返し、使えない答えなら投げる */
type Job = { id: string; ask: (client: Client) => PromiseLike<Message>; read: (message: Message) => Save | null }

/** 始める取引。済んだ回なら、保存した結果を返す */
export type Begin = (
  sql: SqlStorage,
  user: User,
  now: string,
  args: Record<string, unknown>,
) => { saved: unknown } | Job

/** 依頼者を読み直して、1つの取引の中で run を実行する */
type Transaction = <Result>(run: (sql: SqlStorage, now: string) => Result) => Result

/**
 * 押さえた1回で AI に頼み、答えを保存して返す。
 * 待つ間に状態は変わるので、保存と回の終わりは、読み直してから行う
 */
export async function answer(client: Client, transaction: Transaction, { id, ask, read }: Job) {
  /** 保存せずに回を終える。AI が答えた回は、画面へのエラー名を渡して数える */
  const drop = (answered?: 'words_refused' | 'make_unusable') =>
    transaction((sql, now) => dropMake(sql, id, now, answered))

  // 答えが返った回は、費用がかかるので、保存できなくても数える
  let message: Message
  try {
    message = await ask(client)
  } catch (error) {
    // 残高切れ、混雑、打ち切りなどの原因は、この記録で分かる
    console.error('AI の答えが返らなかった', error)
    drop()
    throw refuse('make_failed')
  }
  let save: Save | null
  try {
    save = read(message)
  } catch (error) {
    console.error('AI の答えが使えない', error)
    drop('make_unusable')
    throw refuse('make_unusable')
  }
  if (!save) {
    drop('words_refused')
    throw refuse('words_refused')
  }
  try {
    return transaction(save)
  } catch (error) {
    console.error('AI の答えを保存できない', error)
    drop('make_unusable')
    throw refuse('make_unusable')
  }
}

function dropMake(sql: SqlStorage, id: string, now: string, error?: string) {
  const ended = error
    ? sql.exec(
        'UPDATE makes SET done_at = ?, error = ? WHERE id = ? AND done_at IS NULL AND created_at > ? RETURNING id',
        now,
        error,
        id,
        runningSince(now),
      )
    : sql.exec('DELETE FROM makes WHERE id = ? AND done_at IS NULL RETURNING id', id)
  if (!ended.toArray().length) throw new Error('終える回がありません')
}

/** 作っている途中の回の機械と作り手。2分たった回と、消えた回には書かない */
function running(sql: SqlStorage, id: string, now: string) {
  const [machine] = sql
    .exec<{ id: string; creator: string }>(
      `SELECT s.id, s.creator_id AS creator FROM makes m JOIN sets s ON s.id = m.set_id
       WHERE m.id = ? AND m.done_at IS NULL AND m.created_at > ?`,
      id,
      runningSince(now),
    )
    .toArray()
  if (!machine) throw new Error('作っている途中の回がありません')
  // 待つ間に審査に出た機械などには書かない
  lockEditableSet(sql, machine.creator, machine.id)
  return machine
}

const length = (value: unknown) => (typeof value === 'string' ? [...value].length : 0)

/**
 * itemId があれば、その品を words のとおりに直す。品名と設計図は表から読み、依頼の品名と設計図は読まない。
 * photo は AI に渡すだけで、保存も記録もしない
 */
export const beginItem: Begin = (sql, user, now, args) => {
  if (user.anonymous) throw new ApiError('sign_in_required', 401)
  const { words, secret = false, photo } = args
  if (typeof words !== 'string' || typeof secret !== 'boolean') throw refuse('invalid_set')
  const id = uuid(args.id)
  const machineId = uuid(args.machineId)
  const itemId = args.itemId === undefined || args.itemId === null ? null : uuid(args.itemId)

  const [old] = sql
    .exec<{ created_at: string; done_at: string | null; item_id: string | null; error: string | null; creator_id: string }>(
      `SELECT m.created_at, m.done_at, m.item_id, m.error, s.creator_id FROM makes m JOIN sets s ON s.id = m.set_id
       WHERE m.id = ?`,
      id,
    )
    .toArray()
  if (old) {
    if (old.creator_id !== user.id) throw refuse('invalid_set')
    if (old.done_at !== null) {
      if (old.item_id !== null) return { saved: itemJson(sql, user.id, old.item_id) }
      // 保存した品が後で消されていれば invalid_set
      throw refuse((old.error ?? 'invalid_set') as keyof typeof STATUS)
    }
    if (old.created_at > runningSince(now)) throw refuse('make_running')
    // 途中で止まった回は、始めからやり直す
    sql.exec('DELETE FROM makes WHERE id = ?', id)
  }

  lockEditableSet(sql, user.id, machineId)
  // 直す品
  const [item] = sql
    .exec<{ name: string; words: string | null; recipe: string }>(
      'SELECT name, words, recipe FROM items WHERE id = ? AND set_id = ?',
      itemId,
      machineId,
    )
    .toArray()
  if (length(words) < 1 || length(words) > 60 || (itemId !== null && !item)) throw refuse('invalid_set')
  if (photo !== undefined && !isPhoto(photo)) throw refuse('invalid_set')
  if (makesLeft(sql, machineId, now) < 1) throw refuse('make_limit')
  sql.exec('INSERT INTO makes (id, set_id, created_at) VALUES (?, ?, ?)', id, machineId, now)

  // AI には、機械の名前と小分類の一覧も渡す
  const shelving = {
    machine: sql.exec<{ name: string }>('SELECT name FROM sets WHERE id = ?', machineId).one().name,
    labels: sql
      .exec<{ id: number; name: string }>(
        'SELECT id, name FROM labels WHERE parent_id IS NOT NULL ORDER BY parent_id, position, id',
      )
      .toArray(),
  }
  // 直す時も、品の言葉（元の題材）は変えない
  const subject = item ? item.words : words

  return {
    id,
    ask: (client) =>
      item
        ? askEdit(client, words, { name: item.name, recipe: JSON.parse(item.recipe) }, shelving, guide, photo)
        : ask(client, words, shelving, guide, photo),
    read: (message) => {
      const made = read(message, shelving.labels)
      if (!made) return null
      // 設計図を保存するのは、ここだけ。secret は足す品にだけ使い、直す品のシークレットは変えない
      return (sql, now) => {
        const machine = running(sql, id, now)
        const values = [made.name, subject, JSON.stringify(made.recipe), made.label]
        const [saved] = (
          itemId === null
            ? sql.exec<{ id: string }>(
                `INSERT INTO items (name, words, recipe, label_id, id, set_id, secret, position)
                 SELECT ?, ?, ?, ?, ?, ?, ?, coalesce(max(position), 0) + 1 FROM items WHERE set_id = ?
                 RETURNING id`,
                ...values,
                crypto.randomUUID(),
                machine.id,
                Number(secret),
                machine.id,
              )
            : sql.exec<{ id: string }>(
                'UPDATE items SET name = ?, words = ?, recipe = ?, label_id = ? WHERE id = ? AND set_id = ? RETURNING id',
                ...values,
                itemId,
                machine.id,
              )
        ).toArray()
        // 作っている間に消された品
        if (!saved) throw refuse('invalid_set')
        sql.exec('UPDATE makes SET done_at = ?, item_id = ? WHERE id = ?', now, saved.id, id)
        return itemJson(sql, machine.creator, saved.id)
      }
    },
  }
}

/** 個数の指定。省くと AI が決める */
function count(value: unknown) {
  if (value !== undefined && !Number.isInteger(value)) throw refuse('invalid_set')
  return value as number | undefined
}

/** 題材が決まった機械には、引数を読まずに保存した題材を返す */
export const beginPlan: Begin = (sql, user, now, args) => {
  if (user.anonymous) throw new ApiError('sign_in_required', 401)
  const { theme } = args
  if (typeof theme !== 'string') throw refuse('invalid_set')
  const counts = { standard: count(args.standard), secret: count(args.secret) }
  const id = uuid(args.id)
  const machineId = uuid(args.machineId)

  const [set] = sql
    .exec<{ slots: string | null }>('SELECT slots FROM sets WHERE id = ? AND creator_id = ?', machineId, user.id)
    .toArray()
  if (set?.slots) return { saved: JSON.parse(set.slots) as unknown }

  lockEditableSet(sql, user.id, machineId)
  // ほかの機械の回の番号は使えない
  if (sql.exec('SELECT 1 FROM makes WHERE id = ? AND set_id <> ?', id, machineId).toArray().length)
    throw refuse('invalid_set')
  // 答えが返って決まらなかった回の番号は、同じエラーにして、送り直しを2回に数えない
  const [answered] = sql
    .exec<{ error: string | null }>(
      'SELECT error FROM makes WHERE id = ? AND set_id = ? AND done_at IS NOT NULL',
      id,
      machineId,
    )
    .toArray()
  if (answered) throw refuse((answered.error ?? 'invalid_set') as keyof typeof STATUS)
  const { standard = 5, secret = 0 } = counts
  if (
    sql.exec('SELECT 1 FROM items WHERE set_id = ?', machineId).toArray().length ||
    length(theme) < 1 ||
    length(theme) > 60 ||
    standard < 5 ||
    standard > 8 ||
    secret < 0 ||
    secret > 2
  )
    throw refuse('invalid_set')
  if (isMaking(sql, machineId, now)) throw refuse('make_running')
  // 1台分の最大は10回
  if (makesLeft(sql, machineId, now) < 10) throw refuse('make_limit')
  // 同じ番号の行が残っていれば、途中で止まった回。始めからやり直す
  sql.exec('DELETE FROM makes WHERE id = ? AND set_id = ?', id, machineId)
  sql.exec('INSERT INTO makes (id, set_id, created_at) VALUES (?, ?, ?)', id, machineId, now)

  return {
    id,
    ask: (client) => askPlan(client, theme, counts),
    read: (message) => {
      const slots = readPlan(message, counts)
      if (!slots) return null
      // 題材が決まった回は、行を消して回数を減らさない
      return (sql, now) => {
        const machine = running(sql, id, now)
        sql.exec('DELETE FROM makes WHERE id = ?', id)
        sql.exec('UPDATE sets SET theme = ?, slots = ? WHERE id = ?', theme, JSON.stringify(slots), machine.id)
        return slots
      }
    },
  }
}
