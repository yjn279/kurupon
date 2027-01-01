// 日ごとの数字（daily_numbers）。この試験のサーバーには、この試験の記録しか無い
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { jstDate } from '../../server/rules.ts'
import { call, placeSet, registeredUser, sql, type User } from './helpers.ts'

/** 日本の日時を、保存する形（UTC）にする */
const at = (day: number, time = '12:00:00') => new Date(`2001-03-0${day}T${time}+09:00`).toISOString()

const numbers = () =>
  sql("SELECT * FROM daily_numbers WHERE day BETWEEN '2001-03-01' AND '2001-03-04' ORDER BY day")

const row = (day: string, values: number[]) => {
  const [rollers, returned, payers, paid_rolls, sets_created, trades_completed, unused_coins] = values
  return { day, rollers, returned, payers, paid_rolls, sets_created, trades_completed, unused_coins }
}
const expected = [
  row('2001-03-01', [2, 1, 1, 2, 1, 0, 5]),
  row('2001-03-02', [2, 1, 1, 1, 0, 1, 2]),
  row('2001-03-03', [1, 0, 0, 0, 0, 0, 2]),
  row('2001-03-04', [0, 0, 0, 0, 0, 0, 2]),
]

const roll = async (itemId: string, user: User, day: number, pay: 'free' | 'coin', time?: string) => {
  const id = randomUUID()
  await sql(
    'INSERT INTO capsules (id, item_id, owner_id, pulled_by, free_on, free_no, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    itemId,
    user.id,
    user.id,
    pay === 'free' ? `2001-03-0${day}` : null,
    pay === 'free' ? 1 : null,
    at(day, time),
  )
  return id
}

const buy = (user: User, coins: number, day: number, { refunded, sandbox }: { refunded?: number; sandbox?: boolean } = {}) =>
  sql(
    'INSERT INTO purchases (id, user_id, coins, created_at, paid_at, refunded_at, sandbox) VALUES (?, ?, ?, ?, ?, ?, ?)',
    randomUUID(),
    user.id,
    coins,
    at(day, '09:00:00'),
    at(day, '09:00:00'),
    refunded ? at(refunded) : null,
    Number(Boolean(sandbox)),
  )

test('回された記録が無ければ、行が無い', async () => {
  assert.deepEqual(await sql('SELECT * FROM daily_numbers'), [])
})

test('日ごとの数字が手計算と一致し、Sandbox の購入者と付与を受けた人は数えない', async () => {
  const [a, b, c, sandbox] = await Promise.all(Array.from({ length: 4 }, () => registeredUser()))
  const set = await placeSet({ creator: await registeredUser() })
  const item = set.items[0].id
  // 1日目: a と b が回す。a はコインで2回
  const first = await roll(item, a, 1, 'free')
  await roll(item, a, 1, 'coin')
  await roll(item, a, 1, 'coin', '23:59:59')
  await roll(item, b, 1, 'free')
  await roll(item, sandbox, 1, 'coin')
  // 2日目: a と c が回す。b は来ない
  await roll(item, a, 2, 'free', '00:00:00')
  await roll(item, c, 2, 'coin')
  // 3日目: c が回す
  await roll(item, c, 3, 'free')

  await buy(a, 10, 1)
  // c は1枚を買って2日目に使い、3日目に返金される。残高は -1 になり、0と数える
  await buy(c, 1, 2, { refunded: 3 })
  await buy(sandbox, 10, 1, { sandbox: true })

  const extra = await placeSet({ creator: a, status: 'pending' })
  const draft = await placeSet({ creator: a, status: 'draft' })
  const official = await placeSet()
  // a は2台を作り始め、1日目と2日目にコイン3枚ずつ使う
  for (const [id, day] of [
    [extra.id, 1],
    [draft.id, 2],
    [official.id, 1],
  ] as const)
    await sql('UPDATE sets SET created_at = ? WHERE id = ?', at(day), id)
  await sql('UPDATE sets SET paid_coins = 3 WHERE id IN (?, ?)', extra.id, draft.id)
  await sql(
    'INSERT INTO trades (id, capsule_id, want_item_id, offered_by, accepted_by, completed_at) VALUES (?, ?, ?, ?, ?, ?)',
    randomUUID(),
    first,
    set.items[1].id,
    a.id,
    b.id,
    at(2),
  )

  // 退会しても、過去の日の数字は変わらない
  await sql('DELETE FROM users WHERE id = ?', b.id)
  assert.deepEqual(await numbers(), expected)
  const [{ last }] = await sql('SELECT max(day) AS last FROM daily_numbers')
  assert.equal(last, jstDate(new Date().toISOString()))

  // 付与を受けた人は、本物の購入があっても、無料とコインの回転がどの列にも入らず、作った人の収益も生まない
  const granted = await registeredUser()
  const creator = await registeredUser()
  const theirs = await placeSet({ creator })
  await sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 5, '試験')", granted.id)
  await buy(granted, 10, 1)
  await roll(item, granted, 2, 'free')
  await roll(item, granted, 2, 'coin', '13:00:00')
  assert.deepEqual(await numbers(), expected)
  const today = () => sql('SELECT * FROM daily_numbers ORDER BY day DESC LIMIT 1')
  const before = await today()
  for (const pay of ['free', 'coin']) await call(granted, 'roll', { machine_id: theirs.id, pay })
  assert.deepEqual(await today(), before)
  assert.equal((await call(creator, 'my_state')).earnedYen, 0)
})

test('付与の前後で、購入の記録と日ごとの数字は変わらず、残高だけが増える', async () => {
  // Sandbox で買った口座に付与する
  const owner = await registeredUser()
  await buy(owner, 1, 1, { sandbox: true })
  const records = async () => [await sql('SELECT * FROM purchases ORDER BY id'), await numbers()]
  const before = await records()
  await sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 10000, '試験')", owner.id)
  assert.deepEqual(await records(), before)
  assert.equal((await call(owner, 'my_state')).coins, 10001)
})
