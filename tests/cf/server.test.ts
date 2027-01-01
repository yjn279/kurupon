// 土台。匿名の開始、トークンの確かめ、回数の制限、表の適用
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { startServer } from '../../scripts/workerd.ts'
import {
  anonymousUser,
  giveCoins,
  giveItem,
  placeSet,
  post,
  registeredUser,
  rejects,
  server,
  sql,
  store,
  tokenHash,
} from './helpers.ts'

test('匿名の開始はトークンを返し、表には SHA-256 の値だけが残る', async () => {
  const { status, data } = await post('/auth/anonymous')
  assert.equal(status, 200)
  assert.match(data.token, /^[0-9a-f]{64}$/)
  const tables = await sql<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*'",
  )
  const rows = await Promise.all(tables.map(({ name }) => sql(`SELECT * FROM ${name}`)))
  const stored = JSON.stringify(rows)
  assert.ok(stored.includes(tokenHash(data.token)))
  assert.ok(!stored.includes(data.token))
})

test('SQL で書いた利用者とトークンで呼べて、消すと session_lost になる', async () => {
  const user = { id: randomUUID(), token: randomBytes(32).toString('hex') }
  await rejects(user, 'nothing', {}, 'session_lost')
  await sql('INSERT INTO users (id) VALUES (?)', user.id)
  await sql('INSERT INTO sessions (token_hash, user_id) VALUES (?, ?)', tokenHash(user.token), user.id)
  await rejects(user, 'nothing', {}, 'not_found')
  await sql('DELETE FROM users WHERE id = ?', user.id)
  await rejects(user, 'nothing', {}, 'session_lost')
})

test('トークンが無いか形が違えば sign_in_required、知らない入口は not_found', async () => {
  const { token } = await anonymousUser()
  for (const headers of [{}, { Authorization: token }, { Authorization: 'Bearer abc' }])
    assert.deepEqual(await post('/rpc/my_state', { headers }), { status: 401, data: { error: 'sign_in_required' } })
  for (const path of ['/', '/auth', '/sql', '/rpc', '/rpc/', '/rpc/constructor', '/rpc/toString'])
    assert.deepEqual(await post(path, { token }), { status: 404, data: { error: 'not_found' } }, path)
  const got = await fetch(new URL('/auth/anonymous', server.url))
  assert.equal(got.status, 404)
})

test('同じ回線の匿名の開始は、回数を超えると rate_limited', async (t) => {
  const limited = await startServer({ vars: store.vars, limit: 3 })
  t.after(() => limited.close())
  const start = () => post('/auth/anonymous', { url: limited.url })
  // 数え直しの区切りをまたいでも、8回のうちに制限にかかる
  const replies = []
  for (let i = 0; i < 8; i++) replies.push(await start())
  assert.deepEqual(replies.slice(0, 3).map(({ status }) => status), [200, 200, 200])
  assert.deepEqual(
    replies.find(({ status }) => status !== 200),
    { status: 429, data: { error: 'rate_limited' } },
  )
  const [{ users }] = await limited.sql<{ users: number }>('SELECT count(*) AS users FROM users')
  assert.equal(users, replies.filter(({ status }) => status === 200).length)
})

test('起動し直しても、表の適用は二重にならない', async () => {
  const counts = () =>
    sql(
      'SELECT (SELECT count(*) FROM migrations) AS migrations, (SELECT count(*) FROM sets) AS sets, (SELECT count(*) FROM items) AS items, (SELECT count(*) FROM labels) AS labels',
    )
  const before = await counts()
  await server.restart()
  assert.equal((await post('/auth/anonymous')).status, 200)
  assert.deepEqual(await counts(), before)
  assert.deepEqual(before, [{ migrations: 1, sets: 5, items: 35, labels: 30 }])
})

test('前提づくりの行が表の決まりに通り、決まりに反する行は入らない', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, standard: 4, secret: 1 })
  await giveCoins(user, 2)
  const capsule = await giveItem(user, set.items[0].id)
  const [row] = await sql(
    'SELECT c.owner_id, (SELECT count(*) FROM purchases WHERE user_id = c.owner_id) AS coins FROM capsules c WHERE c.id = ?',
    capsule,
  )
  assert.deepEqual(row, { owner_id: user.id, coins: 2 })
  await assert.rejects(giveItem(user, randomUUID()), /FOREIGN KEY/)
  await assert.rejects(sql("UPDATE sets SET color = 'red' WHERE id = ?", set.id), /CHECK/)
  await assert.rejects(sql('UPDATE items SET position = 1 WHERE id = ?', set.items[0].id), /UNIQUE/)
})
