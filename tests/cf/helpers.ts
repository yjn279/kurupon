// 試験のファイルごとに、空のサーバーと Apple の代役を1つずつ起動する。呼び出しは HTTP、前提づくりと確かめは SQL
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { startStore } from '../../scripts/store.ts'
import { startServer } from '../../scripts/workerd.ts'

export const store = await startStore()
export const server = await startServer({ vars: store.vars })
after(async () => {
  await server.close()
  store.close()
})
export const sql = server.sql

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex')

/** POST の依頼。返事の状態と中身を返す */
export async function post(
  path: string,
  { token, body, headers, url = server.url }: { token?: string; body?: object; headers?: object; url?: URL } = {},
): Promise<{ status: number; data: any }> {
  const response = await fetch(new URL(path, url), {
    method: 'POST',
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
  })
  // サーバーの失敗（500）の返事は JSON でない
  const json = response.headers.get('Content-Type')?.includes('json')
  return { status: response.status, data: json ? await response.json() : await response.text() }
}

export type User = { id: string; token: string }

export async function anonymousUser(): Promise<User> {
  const { status, data } = await post('/auth/anonymous')
  assert.equal(status, 200)
  const [{ id }] = await sql<{ id: string }>('SELECT user_id AS id FROM sessions WHERE token_hash = ?', tokenHash(data.token))
  return { id, token: data.token }
}

/** 本登録の利用者。Apple の確認を通さず、番号を直接入れる */
export async function registeredUser(): Promise<User & { sub: string }> {
  const user = await anonymousUser()
  const sub = randomUUID()
  await sql('UPDATE users SET apple_sub = ? WHERE id = ?', sub, user.id)
  return { ...user, sub }
}

/** 退会。本登録の利用者は、Apple の認可コードを付ける。代役は # より前を Apple の利用者番号にする */
export const deleteAccount = (user: User, authorizationCode?: string) =>
  post('/account/delete', { token: user.token, body: { authorizationCode } })

export async function giveCoins(user: User, count: number) {
  const paid = new Date().toISOString()
  for (let i = 0; i < count; i++)
    await sql('INSERT INTO purchases (id, user_id, coins, paid_at) VALUES (?, ?, 1, ?)', randomUUID(), user.id, paid)
}

/** 回さずに品を持たせる。残高と無料の回数は変わらない */
export async function giveItem(user: User, itemId: string, { opened = true } = {}): Promise<string> {
  const id = randomUUID()
  const at = opened ? new Date().toISOString() : null
  await sql('INSERT INTO capsules (id, item_id, owner_id, opened_at) VALUES (?, ?, ?, ?)', id, itemId, user.id, at)
  return id
}

export type PlacedSet = { id: string; name: string; items: { id: string; name: string; secret: boolean }[] }

/** セットを並べる。creator が無ければ運営の機械 */
export async function placeSet({
  creator,
  standard = 4,
  secret = 0,
  status = 'live',
}: { creator?: User; standard?: number; secret?: number; status?: string } = {}): Promise<PlacedSet> {
  const tag = randomUUID().slice(0, 8)
  const name = `機械${tag}`
  const id = randomUUID()
  await sql(
    "INSERT INTO sets (id, creator_id, name, color, capsule_color, shape, status) VALUES (?, ?, ?, '#ff6644', '#ff6644', 'box', ?)",
    id,
    creator?.id ?? null,
    name,
    status,
  )
  const items = Array.from({ length: standard + secret }, (_, position) => ({
    id: randomUUID(),
    name: `${position < standard ? '定番' : '秘密'}${position}-${tag}`,
    secret: position >= standard,
  }))
  for (const [position, item] of items.entries())
    await sql(
      'INSERT INTO items (id, set_id, position, name, recipe, words, secret) VALUES (?, ?, ?, ?, ?, ?, ?)',
      item.id,
      id,
      position,
      item.name,
      JSON.stringify({ test: position }),
      creator ? `言葉${position}` : null,
      Number(item.secret),
    )
  return { id, name, items }
}

/** 番号を指定しない呼び出しには、毎回新しい番号を付ける */
const numbered = (fn: string, args: object) =>
  ['roll', 'start_set', 'request_payout'].includes(fn) ? { id: randomUUID(), ...args } : args

const rpc = (user: User, fn: string, args: object = {}) =>
  post(`/rpc/${fn}`, { token: user.token, body: numbered(fn, args) })

/** 利用者として関数を呼ぶ */
export async function call<T = any>(user: User, fn: string, args: object = {}): Promise<T> {
  const { status, data } = await rpc(user, fn, args)
  assert.equal(status, 200, `${fn}: ${data?.error}`)
  return data as T
}

/** 一覧を最後まで読んだ、機械の番号 */
export async function listedIds(user: User, label?: number): Promise<string[]> {
  const ids: string[] = []
  let after = null
  do {
    const page: any = await call(user, 'list_machines', { label, after })
    ids.push(...page.machines.map((machine: any) => machine.id))
    after = page.next
  } while (after)
  return ids
}

/** 関数が決まりどおりのエラー名を返すことを確かめる */
export async function rejects(user: User, fn: string, args: object, name: string) {
  const { data } = await rpc(user, fn, args)
  assert.equal(data?.error, name, `${fn} は ${name} になる`)
}

/** 同じ呼び出しを同時に行い、成功した数とエラー名を返す */
export async function race(user: User, calls: [fn: string, args: object][]) {
  // 接続を先に並列で開いておき、後の呼び出しが確実に重なるようにする
  await Promise.all(calls.map(() => post('/', { token: user.token })))
  const results = await Promise.all(calls.map(([fn, args]) => rpc(user, fn, args)))
  return {
    succeeded: results.filter(({ status }) => status === 200).length,
    errors: results.flatMap(({ status, data }) => (status === 200 ? [] : [data.error as string])),
  }
}

/** check が真になるまで待つ。30秒たっても真にならなければ失敗する */
export async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 30_000
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `30秒待っても、真にならない: ${check}`)
    await sleep(50)
  }
}

/** 代役の Claude API に届いた依頼の本文 */
export const aiRequests = async (): Promise<any[]> => (await fetch(`${store.url}/v1/messages`)).json() as Promise<any[]>

/** AI に頼む入口。id を指定しなければ、毎回新しい番号で送る。鍵は返事に出ない */
export async function make(user: User, kind: 'item' | 'plan', body: object) {
  const reply = await post(`/make/${kind}`, { token: user.token, body: { id: randomUUID(), ...body } })
  assert.ok(!JSON.stringify(reply.data).includes(store.vars.ANTHROPIC_API_KEY), '鍵が応答に出ない')
  return reply
}

/** 言葉からの作成1回を成功させる。label は、代役に選ばせる小分類 */
export async function makeItem(setId: string, user: User, { itemId, label }: { itemId?: string; label?: number } = {}) {
  const words = label ? `ねるカエル[ラベル${label}]` : 'ねるカエル'
  const { status, data } = await make(user, 'item', { machineId: setId, words, itemId })
  assert.equal(status, 200, data?.error)
  return data as { id: string; name: string; recipe: any; words: string; secret: boolean }
}

/** 済んだ回か、途中の回を入れる。minutesAgo は始めてからの分 */
export async function insertMakes(setId: string, count: number, { done = false, minutesAgo = 0 } = {}) {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString()
  for (let i = 0; i < count; i++)
    await sql(
      'INSERT INTO makes (id, set_id, created_at, done_at) VALUES (?, ?, ?, ?)',
      randomUUID(),
      setId,
      at,
      done ? at : null,
    )
}

/** 回された収益を、count 回分まとめて記録する */
export async function earn(set: PlacedSet, count: number) {
  for (let i = 0; i < count; i++)
    await sql('INSERT INTO capsules (id, item_id, creator_yen) VALUES (?, ?, 40)', randomUUID(), set.items[0].id)
}
