// お金と無料の回数を守る決まり。送り直し、同時の依頼、引数の形、日時の形、付与、ブロックの後始末（サーバー）
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  aiRequests,
  anonymousUser,
  call,
  earn,
  giveCoins,
  giveItem,
  placeSet,
  post,
  race,
  registeredUser,
  rejects,
  server,
  sql,
  type User,
} from './helpers.ts'

const machine = async () => placeSet({ creator: await registeredUser() })
const pulls = (user: User) =>
  sql<{ id: string; free_no: number | null; creator_yen: number }>(
    'SELECT id, free_no, creator_yen FROM capsules WHERE pulled_by = ?',
    user.id,
  )

test('同じ番号の同時の送り直しは、全部が同じカプセルを返し、1回分だけ使う', async () => {
  const user = await registeredUser()
  const set = await machine()
  await giveCoins(user, 3)
  for (const pay of ['coin', 'free']) {
    const args = { id: randomUUID(), machine_id: set.id, pay }
    const answers = await Promise.all(Array.from({ length: 10 }, () => call(user, 'roll', args)))
    for (const answer of answers) assert.deepEqual(answer, answers[0])
    // 大文字で送り直しても同じ番号
    assert.deepEqual(await call(user, 'roll', { ...args, id: args.id.toUpperCase() }), answers[0])
  }
  assert.equal((await pulls(user)).length, 2)
  assert.deepEqual([(await call(user, 'my_state')).coins, (await call(user, 'my_state')).freeRolls], [2, 9])
})

test('残高と無料の残りが1回の時の同時の依頼は、1回だけ成功する', async () => {
  const user = await registeredUser()
  const set = await machine()
  await giveCoins(user, 1)
  for (let i = 0; i < 9; i++) await call(user, 'roll', { machine_id: set.id, pay: 'free' })
  for (const [pay, error] of [
    ['free', 'free_roll_used'],
    ['coin', 'not_enough_coins'],
  ]) {
    const result = await race(user, Array.from({ length: 10 }, () => ['roll', { machine_id: set.id, pay }]))
    assert.deepEqual(result, { succeeded: 1, errors: Array(9).fill(error) })
  }
  assert.equal((await pulls(user)).length, 11)
})

test('他人の番号は、何も使わず、中身も返さない', async () => {
  const [owner, other] = [await registeredUser(), await registeredUser()]
  const set = await machine()
  await giveCoins(other, 1)
  const id = randomUUID()
  await call(owner, 'roll', { id, machine_id: set.id, pay: 'free' })
  for (const pay of ['free', 'coin']) await rejects(other, 'roll', { id, machine_id: set.id, pay }, 'machine_unavailable')
  await rejects(other, 'open_capsule', { capsule_id: id }, 'not_owned')
  assert.deepEqual(await pulls(other), [])
  // 引数の利用者番号は読まない
  assert.deepEqual(await call(other, 'list_capsules', { user_id: owner.id }), [])
  assert.equal((await call(other, 'my_state', { user_id: owner.id })).coins, 1)
})

test('大文字の番号は小文字にそろえる', async () => {
  const user = await anonymousUser()
  const set = await machine()
  const up = (id: string) => id.toUpperCase()
  const id = randomUUID()
  const capsule = await call(user, 'roll', { id: up(id), machine_id: up(set.id), pay: 'free' })
  assert.equal(capsule.id, id)
  assert.equal((await call(user, 'get_machine', { machine_id: up(set.id) })).id, set.id)
  const item = await call(user, 'open_capsule', { capsule_id: up(id) })
  await call(user, 'set_want', { item_id: up(item.id), wanted: true })
  assert.deepEqual(await sql('SELECT item_id FROM wants WHERE user_id = ?', user.id), [{ item_id: item.id }])
  await call(user, 'set_want', { item_id: item.id, wanted: false })
  assert.deepEqual(await sql('SELECT item_id FROM wants WHERE user_id = ?', user.id), [])
})

test('形の違う引数は invalid_request で、何も変わらない', async () => {
  const user = await anonymousUser()
  const set = await machine()
  const id = randomUUID()
  const roll = { id, machine_id: set.id, pay: 'free' }
  const at = '2027-01-01T00:00:00.000+00:00'
  const wrong: [string, object][] = [
    ...[null, undefined, 1, 'abc', [set.id], set.id.replaceAll('-', '')].flatMap((value): [string, object][] => [
      ['roll', { ...roll, id: value ?? null }],
      ['roll', { ...roll, machine_id: value }],
      ['get_machine', { machine_id: value }],
      ['open_capsule', { capsule_id: value }],
      ['report_machine', { machine_id: value }],
      ['block_creator', { machine_id: value }],
      ['set_want', { item_id: value, wanted: true }],
    ]),
    ...[null, undefined, 1, 'true'].map((wanted): [string, object] => ['set_want', { item_id: set.items[0].id, wanted }]),
    ...['12', 1.5, [12], {}].map((label): [string, object] => ['list_machines', { label }]),
    ...[[], 'x', 1, {}, { at }, { id }, { at: null, id }, { at: '2027-01-01T00:00:00Z', id }, { at, id: 'x' }].map(
      (after): [string, object] => ['list_machines', { after }],
    ),
  ]
  for (const [fn, args] of wrong) {
    const { status, data } = await post(`/rpc/${fn}`, { token: user.token, body: args })
    assert.deepEqual([status, data], [400, { error: 'invalid_request' }], `${fn} ${JSON.stringify(args)}`)
  }
  for (const body of ['null', '[]', '1', '"x"', '{']) {
    const response = await fetch(new URL('/rpc/roll', server.url), {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}` },
      body,
    })
    assert.deepEqual([response.status, await response.json()], [400, { error: 'invalid_request' }], body)
  }
  for (const pay of [null, undefined, 'gold', 1, ['free']]) await rejects(user, 'roll', { ...roll, pay }, 'invalid_pay')
  assert.deepEqual(await pulls(user), [])
  // null の絞り込みと続きは、省いた時と同じ
  assert.deepEqual(await call(user, 'list_machines', { label: null, after: null }), await call(user, 'list_machines'))
})

// SQLite の length と LIKE は NUL で止まるので、表の決まりに反する前に断る
test('NUL の入った文字列は invalid_request で、何も変わらず、AI を呼ばない', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'draft' })
  await earn(await placeSet({ creator: user }), 75)
  const empty = await placeSet({ creator: user, status: 'draft', standard: 0 })
  await giveCoins(user, 3)
  const look = { name: '\0', color: '#ff6644', capsuleColor: '#ff6644', shape: 'box' }
  const draft = { ...look, name: '屋台', items: [{ id: set.items[0].id, name: '\0', secret: false }] }
  const wrong: [string, object][] = [
    ['/rpc/start_set', { id: randomUUID(), name: '\0', color: '#ff6644', capsule_color: '#ff6644', shape: 'box' }],
    ['/rpc/save_set', { machine_id: set.id, draft: { ...look, items: [] } }],
    ['/rpc/save_set', { machine_id: set.id, draft }],
    ['/rpc/request_payout', { id: randomUUID(), email: 'a\0@example.com' }],
    ['/make/item', { id: randomUUID(), machineId: set.id, words: '\0a' }],
    ['/make/plan', { id: randomUUID(), machineId: empty.id, theme: '\0a' }],
  ]
  const asked = (await aiRequests()).length
  for (const [path, body] of wrong)
    assert.deepEqual(await post(path, { token: user.token, body }), { status: 400, data: { error: 'invalid_request' } }, path)
  assert.equal((await aiRequests()).length, asked)
  assert.equal((await call(user, 'my_state')).coins, 3)
})

test('日時は +00:00 の形で返し、続きの目印をそのまま渡すと重なりも抜けもない', async () => {
  const user = await anonymousUser()
  const set = await machine()
  const form = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/
  const capsule = await call(user, 'roll', { machine_id: set.id, pay: 'free' })
  assert.match(capsule.createdAt, form)
  assert.match((await call(user, 'list_capsules'))[0].createdAt, form)
  // 1ミリ秒ずつ違う機械と、同じ日時の機械が、2ページにわたって並ぶ
  const ids: string[] = []
  for (let i = 0; i < 30; i++) {
    const { id } = await placeSet()
    const ms = String(i < 20 ? i : 20).padStart(3, '0')
    await sql('UPDATE sets SET created_at = ? WHERE id = ?', `2030-01-01T00:00:00.${ms}Z`, id)
    ids.push(id)
  }
  const first = await call(user, 'list_machines')
  assert.match(first.next.at, form)
  const second = await call(user, 'list_machines', { after: first.next })
  const listed = [...first.machines, ...second.machines].map(({ id }: { id: string }) => id)
  const expected = [...ids.slice(20).sort(), ...ids.slice(0, 20).reverse()]
  assert.deepEqual(listed.slice(0, 30), expected)
  assert.equal(new Set(listed).size, listed.length)
})

test('運営の付与は残高に入り、受けた人の回転は作った人の収益を生まない', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const [paid, granted] = [await registeredUser(), await registeredUser()]
  await giveCoins(paid, 1)
  await sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 2, '試験')", granted.id)
  assert.equal((await call(granted, 'my_state')).coins, 2)
  for (const user of [paid, granted]) await call(user, 'roll', { machine_id: set.id, pay: 'coin' })
  assert.deepEqual(
    [(await pulls(paid))[0].creator_yen, (await pulls(granted))[0].creator_yen],
    [40, 0],
  )
  assert.equal((await call(granted, 'my_state')).coins, 1)
  const { earnedYen, payableYen } = await call(creator, 'my_state')
  assert.deepEqual([earnedYen, payableYen], [40, 40])
})

test('ブロックと同じ取引で、相手の品を含む自分の募集が消え、両向きの友だちが解ける', async () => {
  const [me, creator, friend] = [await registeredUser(), await registeredUser(), await registeredUser()]
  const theirs = await placeSet({ creator })
  const official = await placeSet()
  const trade = async (from: User, give: string, want: string) => {
    const id = randomUUID()
    const capsule = await giveItem(from, give)
    await sql('INSERT INTO trades (id, capsule_id, want_item_id, offered_by) VALUES (?, ?, ?, ?)', id, capsule, want, from.id)
    return id
  }
  await trade(me, theirs.items[0].id, official.items[0].id)
  await trade(me, official.items[1].id, theirs.items[1].id)
  const kept = [
    await trade(me, official.items[2].id, official.items[3].id),
    await trade(friend, theirs.items[2].id, official.items[0].id),
  ]
  const done = await trade(me, theirs.items[3].id, official.items[0].id)
  await sql('UPDATE trades SET completed_at = created_at WHERE id = ?', done)
  for (const [a, b] of [
    [me, creator],
    [creator, me],
    [me, friend],
  ])
    await sql('INSERT INTO friendships (user_id, friend_id) VALUES (?, ?)', a.id, b.id)

  await call(me, 'block_creator', { machine_id: theirs.id })
  await call(me, 'block_creator', { machine_id: theirs.id })
  const trades = await sql<{ id: string }>('SELECT id FROM trades')
  assert.deepEqual(trades.map(({ id }) => id).sort(), [...kept, done].sort())
  assert.deepEqual(await sql('SELECT user_id, friend_id FROM friendships'), [{ user_id: me.id, friend_id: friend.id }])
  assert.deepEqual(await sql('SELECT user_id, creator_id FROM blocks'), [{ user_id: me.id, creator_id: creator.id }])
})

test('通報は1人1台に1件。運営と自分の機械と、並んだことのない機械は、通報もブロックもできない', async () => {
  const [me, creator] = [await anonymousUser(), await registeredUser()]
  const theirs = await placeSet({ creator })
  await call(me, 'report_machine', { machine_id: theirs.id })
  await call(me, 'report_machine', { machine_id: theirs.id })
  assert.equal((await sql('SELECT * FROM reports WHERE user_id = ?', me.id)).length, 1)
  const refused = [await placeSet(), await placeSet({ creator, status: 'pending' })]
  for (const fn of ['report_machine', 'block_creator']) {
    for (const set of refused) await rejects(me, fn, { machine_id: set.id }, 'machine_unavailable')
    await rejects(creator, fn, { machine_id: theirs.id }, 'machine_unavailable')
  }
})
