// 呼び名、合言葉、友だちの関係。呼び名の言葉の一覧はアプリ（src/lib/model.ts）が持ち、ここでは番号だけを扱う
import { ApiError } from './errors.ts'

const WORDS = 24
const NUMBERS = 90
/** 合言葉に使う、見間違える字を除いた字 */
const CODE_LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

/** 0 以上 limit 未満の、推し量れない整数。どの値も同じ割合で出る */
function randomBelow(limit: number) {
  const bytes = new Uint32Array(1)
  do crypto.getRandomValues(bytes)
  while (bytes[0] >= 2 ** 32 - (2 ** 32 % limit))
  return bytes[0] % limit
}

export function nickname(sql: SqlStorage, uid: string) {
  const [row] = sql
    .exec<{ first: number; second: number; number: number }>(
      'SELECT word1 AS first, word2 AS second, number FROM profiles WHERE user_id = ?',
      uid,
    )
    .toArray()
  return row ?? null
}

/** 呼び名の無い利用者に、空いている組と合言葉を割り当てる */
export function ensureProfile(sql: SqlStorage, uid: string) {
  if (nickname(sql, uid)) return
  const { used } = sql.exec<{ used: number }>('SELECT count(*) AS used FROM profiles').one()
  if (used >= WORDS * WORDS * NUMBERS) throw new ApiError('nickname_full')
  for (;;) {
    const name = [randomBelow(WORDS), randomBelow(WORDS), 10 + randomBelow(NUMBERS)]
    if (sql.exec('SELECT 1 FROM profiles WHERE word1 = ? AND word2 = ? AND number = ?', ...name).toArray().length)
      continue
    const code = Array.from({ length: 8 }, () => CODE_LETTERS[randomBelow(CODE_LETTERS.length)]).join('')
    sql.exec(
      'INSERT INTO profiles (user_id, word1, word2, number, public_id, code) VALUES (?, ?, ?, ?, ?, ?)',
      uid,
      ...name,
      crypto.randomUUID(),
      code,
    )
    return
  }
}

/** 本人に返す物 */
export function profile(sql: SqlStorage, uid: string) {
  const { code } = sql.exec<{ code: string }>('SELECT code FROM profiles WHERE user_id = ?', uid).one()
  return { nickname: nickname(sql, uid), code }
}

/** 言葉を選び直す。数は空いている物から決める。今と同じ言葉なら、何も変えない */
export function chooseWords(sql: SqlStorage, uid: string, first: number, second: number) {
  const now = nickname(sql, uid)
  if (now?.first === first && now.second === second) return
  const taken = new Set(
    sql
      .exec<{ number: number }>('SELECT number FROM profiles WHERE word1 = ? AND word2 = ?', first, second)
      .toArray()
      .map(({ number }) => number),
  )
  const free = Array.from({ length: NUMBERS }, (_, index) => 10 + index).filter((number) => !taken.has(number))
  if (!free.length) throw new ApiError('nickname_full')
  sql.exec(
    'UPDATE profiles SET word1 = ?, word2 = ?, number = ? WHERE user_id = ?',
    first,
    second,
    free[randomBelow(free.length)],
    uid,
  )
}

/** どちらかがもう片方をブロックしている */
export const blockedBetween = (sql: SqlStorage, a: string, b: string) =>
  sql
    .exec(
      'SELECT 1 FROM blocks WHERE (user_id = ? AND creator_id = ?) OR (user_id = ? AND creator_id = ?)',
      a,
      b,
      b,
      a,
    )
    .toArray().length > 0

/** 両向きの行がそろい、どちらもブロックしていない */
export const areFriends = (sql: SqlStorage, a: string, b: string) =>
  sql
    .exec(
      'SELECT 1 FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
      a,
      b,
      b,
      a,
    )
    .toArray().length === 2 && !blockedBetween(sql, a, b)
