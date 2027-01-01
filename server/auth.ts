import { ApiError } from './errors.ts'

export type User = { id: string; anonymous: boolean }

/** 本登録が要る操作 */
export function registered(user: User) {
  if (user.anonymous) throw new ApiError('sign_in_required')
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

const hash = async (token: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))))

/** 新しいトークンと、表に入れるその SHA-256 */
export async function newToken() {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  return { token, hashed: await hash(token) }
}

/** 匿名の利用者を作り、そのトークンを返す */
export async function startAnonymous(storage: DurableObjectStorage) {
  const { token, hashed } = await newToken()
  const id = crypto.randomUUID()
  storage.transactionSync(() => {
    storage.sql.exec('INSERT INTO users (id) VALUES (?)', id)
    storage.sql.exec('INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)', hashed, id)
  })
  return { token }
}

/** 依頼のトークンの SHA-256。トークンが無いか形が違えば sign_in_required */
export async function tokenHash(request: Request) {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) throw new ApiError('sign_in_required', 401)
  return hash(token)
}

/** トークンの持ち主。表に無ければ session_lost。アプリはこれを受けた時だけ、トークンを捨てる */
export function sessionUser(sql: SqlStorage, hashed: string): User {
  const [row] = sql
    .exec<{ id: string; anonymous: number }>(
      'SELECT u.id, u.apple_sub IS NULL AS anonymous FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?',
      hashed,
    )
    .toArray()
  if (!row) throw new ApiError('session_lost', 401)
  return { id: row.id, anonymous: Boolean(row.anonymous) }
}
