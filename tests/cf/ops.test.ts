// 運営の入口（/ops/pending）。運営の鍵を持つ依頼だけが、審査待ちを読める
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startServer } from '../../scripts/workerd.ts'
import { placeSet, registeredUser, server, sql, store } from './helpers.ts'

const key = store.vars.OPERATOR_KEY
const pending = (headers: Record<string, string> = {}, url = server.url, path = '/ops/pending') =>
  fetch(new URL(path, url), { headers })
const bearer = (value: string) => ({ Authorization: `Bearer ${value}` })

test('鍵が無いか違う依頼、利用者のトークン、URL に付けた鍵では読めない', async () => {
  const user = await registeredUser()
  const wrong: Record<string, Record<string, string>> = {
    鍵なし: {},
    違う鍵: bearer('wrong'),
    鍵の一部: bearer(key.slice(0, -1)),
    鍵より長い値: bearer(`${key}x`),
    形の違うヘッダー: { Authorization: key },
    利用者のトークン: bearer(user.token),
  }
  for (const [name, headers] of Object.entries(wrong)) {
    const response = await pending(headers)
    assert.deepEqual([response.status, await response.json()], [401, { error: 'operator_only' }], name)
  }
  assert.equal((await pending({}, server.url, `/ops/pending?key=${key}`)).status, 401)
  // 運営の鍵は、利用者の入口では使えない
  const rpc = await fetch(new URL('/rpc/my_state', server.url), { method: 'POST', headers: bearer(key) })
  assert.equal(rpc.status, 401)
})

test('鍵が設定されていないか空のサーバーは、どんな依頼にも失敗する', async (t) => {
  const { OPERATOR_KEY, ...without } = store.vars
  for (const vars of [without, { ...without, OPERATOR_KEY: '' }, { ...without, OPERATOR_KEY: ' ' }]) {
    const other = await startServer({ vars })
    t.after(() => other.close())
    for (const headers of [{}, bearer(''), bearer('undefined'), bearer(OPERATOR_KEY)])
      assert.equal((await pending(headers, other.url)).status, 500)
  }
})

test('審査待ちの機械だけが古い順に返り、シークレットを含む全部の品の名前、言葉、設計図がある', async () => {
  const creator = await registeredUser()
  const newer = await placeSet({ creator, status: 'pending', standard: 4, secret: 0 })
  const older = await placeSet({ creator, status: 'pending', standard: 8, secret: 2 })
  for (const status of ['draft', 'live', 'returned', 'closed']) await placeSet({ creator, status })
  await sql("UPDATE sets SET created_at = '2001-01-01T00:00:00.000Z' WHERE id = ?", older.id)
  await sql('INSERT INTO set_labels (set_id, label_id) VALUES (?, 9), (?, 8)', older.id, older.id)

  const response = await pending(bearer(key))
  assert.equal(response.status, 200)
  const sets = (await response.json()) as any[]
  assert.deepEqual(sets.map(({ id }) => id), [older.id, newer.id])
  const { items, ...look } = sets[0]
  assert.deepEqual(look, {
    id: older.id,
    name: older.name,
    color: '#ff6644',
    capsuleColor: '#ff6644',
    shape: 'box',
    labels: ['水の生き物', '陸の動物'],
  })
  assert.deepEqual(
    items,
    older.items.map(({ name, secret }, position) => ({ name, words: `言葉${position}`, secret, recipe: { test: position } })),
  )
  assert.ok(!server.logs().join('\n').includes(key))
})
