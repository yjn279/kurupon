// Apple でサインイン、匿名の持ち物の引き継ぎ、退会の、1つの取引で行う部分
import type { User } from './auth.ts'
import { ApiError } from './errors.ts'

/** Apple の確認に渡す値。利用者に1つで、10分の間、一度だけ使える */
export function issueNonce(sql: SqlStorage, user: User, now: string) {
  const nonce = crypto.randomUUID()
  const expires = new Date(Date.parse(now) + 10 * 60_000).toISOString()
  sql.exec('UPDATE users SET nonce = ?, nonce_expires_at = ? WHERE id = ?', nonce, expires, user.id)
  return { nonce }
}

/**
 * 確かめ終えた identity token で本登録する。session は、引き継いだ時に持ち主へ足すトークンの SHA-256。
 * 返すのは、その持ち主に新しいトークンを足したかと、引き継げなかった品の数
 */
export function signIn(
  sql: SqlStorage,
  user: User,
  identity: { sub: string; nonce: string },
  session: string,
  now: string,
) {
  const used = sql.exec(
    'UPDATE users SET nonce = NULL, nonce_expires_at = NULL WHERE id = ? AND nonce = ? AND nonce_expires_at > ? RETURNING apple_sub',
    user.id,
    identity.nonce,
    now,
  )
  const [row] = used.toArray()
  if (!row) throw new ApiError('apple_invalid')
  // 本登録の利用者は、同じ Apple の口座で確かめ直すだけ。別の口座には移れない
  if (!user.anonymous) {
    if (row.apple_sub !== identity.sub) throw new ApiError('invalid_request')
    return { switched: false, leftBehind: 0 }
  }
  const [account] = sql.exec<{ id: string }>('SELECT id FROM users WHERE apple_sub = ?', identity.sub).toArray()
  if (!account) {
    sql.exec('UPDATE users SET apple_sub = ? WHERE id = ?', identity.sub, user.id)
    return { switched: false, leftBehind: 0 }
  }
  sql.exec('INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)', session, account.id)
  return { switched: true, leftBehind: adopt(sql, user.id, account.id) }
}

/** 匿名の持ち物を本登録の利用者へ移し、匿名の利用者を消す。返すのは引き継げなかった品の数 */
function adopt(sql: SqlStorage, anonymous: string, account: string) {
  // 口座がまだ回していなければ、全部移す。回していれば、口座が無料で回していない日の、最初の1個だけを移す。
  // 口座が回したかは、移す前に読む
  const { pulled } = sql
    .exec<{ pulled: number }>('SELECT EXISTS (SELECT 1 FROM capsules WHERE pulled_by = ?) AS pulled', account)
    .one()
  if (pulled)
    sql.exec(
      `UPDATE capsules SET owner_id = ?, pulled_by = ?
       WHERE pulled_by = ? AND free_no = 1 AND free_on NOT IN (
         SELECT free_on FROM capsules WHERE pulled_by = ? AND free_on IS NOT NULL
       )`,
      account,
      account,
      anonymous,
      account,
    )
  else sql.exec('UPDATE capsules SET owner_id = ?, pulled_by = ? WHERE pulled_by = ?', account, account, anonymous)
  // 残った品は、同じ人を2人と数えないように、回した人も空にする。持ち主は匿名の利用者と一緒に空になる
  const left = sql.exec('UPDATE capsules SET pulled_by = NULL WHERE pulled_by = ? RETURNING id', anonymous).toArray()

  // ブロックを写すと、口座の募集と友だちもトリガーで片付く。WHERE は SQLite の ON CONFLICT に要る
  sql.exec(
    `INSERT INTO blocks (user_id, creator_id)
     SELECT ?, creator_id FROM blocks WHERE user_id = ? AND creator_id <> ?
     ON CONFLICT DO NOTHING`,
    account,
    anonymous,
    account,
  )
  sql.exec(
    'INSERT INTO wants (user_id, item_id) SELECT ?, item_id FROM wants WHERE user_id = ? ON CONFLICT DO NOTHING',
    account,
    anonymous,
  )
  sql.exec('DELETE FROM users WHERE id = ?', anonymous)
  return left.length
}

/**
 * データと利用者を消す。ほかの参照は、利用者を消すと空になるか一緒に消える。
 * 回した人、買った人、申請した人、機械を作った人の番号は残る
 */
export function deleteUser(sql: SqlStorage, uid: string) {
  sql.exec('DELETE FROM trades WHERE offered_by = ? AND completed_at IS NULL', uid)
  // 並んだ機械は、持っている人の棚に残るので下げる。並ばなかったセットは消す
  sql.exec(
    `UPDATE sets SET status = 'closed' WHERE creator_id = ? AND (
       status = 'live' OR EXISTS (SELECT 1 FROM capsules c JOIN items i ON i.id = c.item_id WHERE i.set_id = sets.id)
     )`,
    uid,
  )
  sql.exec("DELETE FROM sets WHERE creator_id = ? AND status <> 'closed'", uid)
  sql.exec('DELETE FROM users WHERE id = ?', uid)
}
