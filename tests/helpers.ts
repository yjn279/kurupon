import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// 手元のサーバー（npm run server）を使う
const supabase = (...args: string[]) =>
  execFileSync('node_modules/.bin/supabase', [...args, '--agent', 'no'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  })

const status = JSON.parse(supabase('status', '-o', 'json'))

export const apiUrl: string = status.API_URL
export const publishableKey: string = status.PUBLISHABLE_KEY

export const sql = <Row = Record<string, unknown>>(query: string): Row[] =>
  JSON.parse(supabase('db', 'query', '-o', 'json', query))

/** 行を返さない文（create、drop）を実行する */
export const execute = (query: string) => void supabase('db', 'query', query)

export const newClient = (key: string = status.PUBLISHABLE_KEY) =>
  createClient(status.API_URL, key, { auth: { persistSession: false, autoRefreshToken: false } })

/** 表を直接書ける管理者。運営の操作と、試験の前提づくりに使う */
export const admin = newClient(status.SECRET_KEY)

export type User = { id: string; client: SupabaseClient }

/** check が真になるまで待つ。30秒たっても真にならなければ失敗する */
export async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 30_000
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `30秒待っても、真にならない: ${check}`)
    await sleep(50)
  }
}

export async function anonymousUser(): Promise<User> {
  const client = newClient()
  const { data, error } = await client.auth.signInAnonymously()
  assert.ifError(error)
  return { id: data.user!.id, client }
}

export async function registeredUser(): Promise<User> {
  const client = newClient()
  const { data, error } = await client.auth.signUp({ email: `${randomUUID()}@example.com`, password: randomUUID() })
  assert.ifError(error)
  return { id: data.user!.id, client }
}

export async function giveCoins(user: User, count: number) {
  const paid_at = new Date().toISOString()
  const rows = Array.from({ length: count }, () => ({ user_id: user.id, coins: 1, paid_at }))
  const { error } = await admin.from('purchases').insert(rows)
  assert.ifError(error)
}

/** 回さずに品を持たせる。残高と無料の回数は変わらない */
export async function giveItem(user: User, itemId: string, { opened = true } = {}): Promise<string> {
  const { data, error } = await admin
    .from('capsules')
    .insert({ item_id: itemId, owner_id: user.id, opened_at: opened ? new Date().toISOString() : null })
    .select('id')
    .single()
  assert.ifError(error)
  return data!.id
}

/** start_set と下書きに渡す見た目 */
export const look = (color = '#22aa88') => ({ color, capsuleColor: color, shape: 'box' as const })
export const lookArgs = (color = '#22aa88') => ({ color, capsule_color: color, shape: 'box' })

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
  const set = await admin
    .from('sets')
    .insert({ creator_id: creator?.id ?? null, name, color: '#ff6644', capsule_color: '#ff6644', shape: 'box', status })
    .select('id')
    .single()
  assert.ifError(set.error)
  const items = await admin
    .from('items')
    .insert(
      Array.from({ length: standard + secret }, (_, position) => ({
        set_id: set.data!.id,
        position,
        name: `${position < standard ? '定番' : '秘密'}${position}-${tag}`,
        recipe: { test: position },
        words: creator ? `言葉${position}` : null,
        secret: position >= standard,
      })),
    )
    .select('id, name, secret')
  assert.ifError(items.error)
  return { id: set.data!.id, name, items: items.data! }
}

/** 番号を指定しない呼び出しには、毎回新しい番号を付ける */
const numbered = (fn: string, args: Record<string, unknown>) =>
  ['roll', 'start_set', 'request_payout'].includes(fn) ? { id: randomUUID(), ...args } : args

/** 利用者として関数を呼ぶ */
export async function call<T = any>(user: User, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await user.client.rpc(fn, numbered(fn, args))
  assert.ifError(error)
  return data as T
}

/** 1台の中身。見えなければ null */
export const machineOf = <T = any>(user: User, id: string) => call<T>(user, 'get_machine', { machine_id: id })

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
export async function rejects(user: User, fn: string, args: Record<string, unknown>, name: string) {
  const { error } = await user.client.rpc(fn, numbered(fn, args))
  assert.equal(error?.message, name, `${fn} は ${name} になる`)
}

/** 同じ呼び出しを同時に行い、成功した数とエラー名を返す */
export async function race(user: User, calls: [fn: string, args: Record<string, unknown>][]) {
  // 接続を先に並列で開いておき、後の呼び出しが確実に重なるようにする
  await Promise.all(calls.map(() => user.client.rpc('my_state')))
  const results = await Promise.all(calls.map(([fn, args]) => user.client.rpc(fn, numbered(fn, args))))
  return {
    succeeded: results.filter((r) => !r.error).length,
    errors: results.flatMap((r) => (r.error ? [r.error.message] : [])),
  }
}

export async function pulledCount(user: User): Promise<number> {
  const { count, error } = await admin
    .from('capsules')
    .select('*', { count: 'exact', head: true })
    .eq('pulled_by', user.id)
  assert.ifError(error)
  return count!
}

/** サーバーとして、言葉からの作成1回を成功させる */
export async function makeItem(
  setId: string,
  user: User,
  { itemId, recipe = {}, label = 8 }: { itemId?: string; recipe?: object; label?: number } = {},
) {
  const id = randomUUID()
  const begun = await admin.rpc('begin_make', { id, user_id: user.id, machine_id: setId, words: 'ねるカエル', item_id: itemId })
  assert.ifError(begun.error)
  const made = await admin.rpc('finish_make', {
    make_id: id,
    name: 'カエル',
    words: 'ねるカエル',
    recipe,
    label,
    item_id: itemId,
  })
  assert.ifError(made.error)
  return made.data as { id: string; name: string; recipe: object; words: string; secret: boolean }
}
