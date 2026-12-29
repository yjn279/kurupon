import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  admin,
  anonymousUser,
  call,
  giveItem,
  placeSet,
  race,
  registeredUser,
  rejects,
  type PlacedSet,
  type User,
} from './helpers.ts'

const times = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value)

const trades = (user: User) => call<any[]>(user, 'list_trades')
const offer = (user: User, give: string, want: string) =>
  call(user, 'offer_trade', { give_item_id: give, want_item_id: want })
const itemOf = async (user: User, set: PlacedSet, itemId: string) =>
  (await call<any[]>(user, 'list_machines')).find((m) => m.id === set.id)?.items.find((i: any) => i.id === itemId)
/** user の募集で、want が欲しい物の番号 */
const tradeWanting = async (viewer: User, want: string) => (await trades(viewer)).find((t) => t.want.id === want)?.id

const capsulesOf = async (set: PlacedSet) => {
  const { data, error } = await admin
    .from('capsules')
    .select('owner_id, item_id')
    .in('item_id', set.items.map((i) => i.id))
  assert.ifError(error)
  return data!
}
/** 持ち主ごと、品ごとの個数 */
const holdings = async (users: User[], set: PlacedSet) => {
  const capsules = await capsulesOf(set)
  return users.map((user) =>
    set.items.map((item) => capsules.filter((c) => c.owner_id === user.id && c.item_id === item.id).length),
  )
}
/** 品ごとの総数 */
const total = async (set: PlacedSet) => {
  const capsules = await capsulesOf(set)
  return set.items.map((item) => capsules.filter((c) => c.item_id === item.id).length)
}

async function traders(count = 2) {
  const set = await placeSet({ creator: await registeredUser() })
  const users = await Promise.all(Array.from({ length: count }, () => registeredUser()))
  return { set, users, x: set.items[0].id, y: set.items[1].id }
}

test('出す、応じる、入れ替わる。一覧は募集中だけで、応じられるかが分かる', async () => {
  const {
    set,
    users: [a, b],
    x,
    y,
  } = await traders()
  await giveItem(a, x)
  await offer(a, x, y)

  assert.equal((await itemOf(a, set, x)).offered, 1)
  const mine = (await trades(a)).find((t) => t.want.id === y)
  assert.deepEqual([mine.mine, mine.canAccept, mine.give.id], [true, false, x])
  const seen = (await trades(b)).find((t) => t.id === mine.id)
  assert.deepEqual([seen.mine, seen.canAccept], [false, false])
  await rejects(b, 'accept_trade', { id: mine.id }, 'not_owned')
  await rejects(a, 'accept_trade', { id: mine.id }, 'trade_unavailable')

  await giveItem(b, y)
  assert.equal((await trades(b)).find((t) => t.id === mine.id).canAccept, true)
  await call(b, 'accept_trade', { id: mine.id })

  assert.deepEqual(await holdings([a, b], set), [
    [0, 1, 0, 0],
    [1, 0, 0, 0],
  ])
  assert.equal((await itemOf(a, set, x)).offered, 0)
  assert.ok((await trades(a)).every((t) => t.id !== mine.id))
  await rejects(a, 'cancel_trade', { id: mine.id }, 'trade_unavailable')
  await rejects(await registeredUser(), 'accept_trade', { id: mine.id }, 'trade_unavailable')
})

test('自分の募集は、ほかの募集が100件を超えても全部返る', async () => {
  const { users: [a, b], x, y } = await traders()
  await giveItem(a, x)
  await offer(a, x, y)
  const mine = await tradeWanting(a, y)
  const ids = await Promise.all(Array.from({ length: 101 }, () => giveItem(b, x)))
  assert.ifError((await admin.from('trades').insert(ids.map((capsule_id) => ({ capsule_id, want_item_id: y })))).error)
  const listed = await trades(a)
  assert.deepEqual(listed.filter((t) => t.mine).map((t) => t.id), [mine])
  assert.equal(listed.filter((t) => !t.mine).length, 100)
  // ほかの試験の一覧に残さない
  assert.ifError((await admin.from('trades').delete().in('capsule_id', ids)).error)
})

test('ブロックした人が作った品を含む募集は出せない', async () => {
  const { set, users: [a], x, y } = await traders()
  await giveItem(a, x)
  await call(a, 'block_creator', { machine_id: set.id })
  await rejects(a, 'offer_trade', { give_item_id: x, want_item_id: y }, 'trade_unavailable')
})

test('G8 シークレットは、手放すと名前が見えなくなる', async () => {
  const set = await placeSet({ creator: await registeredUser(), secret: 1 })
  const [a, b] = [await registeredUser(), await registeredUser()]
  const [plain, secret] = [set.items[0], set.items[4]]
  await giveItem(a, secret.id)
  await giveItem(b, plain.id)
  await offer(a, secret.id, plain.id)
  assert.equal((await itemOf(a, set, secret.id)).name, secret.name)
  // 持っていない人には、募集でも名前が無い
  const seen = (await trades(b)).find((t) => t.give.id === secret.id)
  assert.equal(seen.give.name, null)
  assert.ok(!JSON.stringify(seen).includes(secret.name))

  await call(b, 'accept_trade', { id: seen.id })
  assert.equal((await itemOf(a, set, secret.id)).name, null)
  assert.ok(!JSON.stringify(await call(a, 'list_machines')).includes(secret.name))
  assert.equal((await itemOf(b, set, secret.id)).name, secret.name)
})

test('G17 1件に同時に10人が応じても、成立は1回だけ', async () => {
  const { set, users, x, y } = await traders(11)
  const [owner, ...others] = users
  await giveItem(owner, x)
  await Promise.all(others.map((user) => giveItem(user, y)))
  await offer(owner, x, y)
  const id = await tradeWanting(owner, y)
  const before = await total(set)

  await Promise.all(others.map((user) => user.client.rpc('my_state')))
  const results = await Promise.all(others.map((user) => user.client.rpc('accept_trade', { id })))
  assert.equal(results.filter((r) => !r.error).length, 1)
  assert.deepEqual(
    results.flatMap((r) => (r.error ? [r.error.message] : [])),
    times(9, 'trade_unavailable'),
  )
  assert.deepEqual(await total(set), before)
  assert.deepEqual(await holdings([owner], set), [[0, 1, 0, 0]])
})

test('G17 応じると取り消すが重なっても、結果はどちらか一方', async () => {
  const {
    set,
    users: [a, b],
    x,
    y,
  } = await traders()
  await giveItem(a, x)
  await giveItem(b, y)
  for (let round = 0; round < 10; round++) {
    const [aGives, bGives] = (await holdings([a], set))[0][0] === 1 ? [x, y] : [y, x]
    await offer(a, aGives, bGives)
    const id = await tradeWanting(a, bGives)
    const [accepted, cancelled] = await Promise.all([
      b.client.rpc('accept_trade', { id }),
      a.client.rpc('cancel_trade', { id }),
    ])
    assert.equal([accepted, cancelled].filter((r) => !r.error).length, 1)
    assert.equal((accepted.error ?? cancelled.error)!.message, 'trade_unavailable')
    const moved = (await holdings([a], set))[0][set.items.findIndex((i) => i.id === bGives)] === 1
    assert.equal(moved, !accepted.error)
  }
})

test('G18 同じ1個は二重に出せず、出している1個ではほかの交換に応じられない', async () => {
  const {
    set,
    users: [a, b],
    x,
    y,
  } = await traders()
  const z = set.items[2].id
  await giveItem(a, x)
  const args = [x, x, y, z].slice(1).map((want) => ['offer_trade', { give_item_id: x, want_item_id: want }])
  const result = await race(a, times(3, args).flat() as [string, Record<string, unknown>][])
  assert.equal(result.succeeded, 1)

  await giveItem(b, y)
  await offer(b, y, x)
  const id = (await trades(a)).find((t) => t.give.id === y && !t.mine && t.want.id === x)
  assert.equal(id.canAccept, false)
  await rejects(a, 'accept_trade', { id: id.id }, 'not_owned')

  await call(a, 'cancel_trade', { id: (await trades(a)).find((t) => t.mine).id })
  await call(a, 'accept_trade', { id: id.id })
})

test('未開封の品、持っていない品、同じ品、並んでいない機械の品は出せない', async () => {
  const {
    users: [a, b],
    x,
    y,
  } = await traders()
  const closed = await placeSet({ creator: await registeredUser(), status: 'closed' })
  const args = (give: string, want: string) => ({ give_item_id: give, want_item_id: want })

  await rejects(a, 'offer_trade', args(x, y), 'not_owned')
  await giveItem(a, x, { opened: false })
  await rejects(a, 'offer_trade', args(x, y), 'not_owned')
  await giveItem(a, x)
  await rejects(a, 'offer_trade', args(x, x), 'trade_unavailable')
  await rejects(a, 'offer_trade', args(x, closed.items[0].id), 'trade_unavailable')
  await rejects(a, 'offer_trade', args(x, randomUUID()), 'trade_unavailable')
  await giveItem(a, closed.items[0].id)
  await rejects(a, 'offer_trade', args(closed.items[0].id, y), 'trade_unavailable')
  await rejects(b, 'cancel_trade', { id: randomUUID() }, 'trade_unavailable')
})

test('下げた機械の品を含む募集は、出した本人にだけ返り、応じられない', async () => {
  const {
    set,
    users: [a, b],
    x,
    y,
  } = await traders()
  await giveItem(a, x)
  await giveItem(b, y)
  await offer(a, x, y)
  const id = await tradeWanting(a, y)
  assert.ifError((await admin.from('sets').update({ status: 'closed' }).eq('id', set.id)).error)

  assert.ok((await trades(b)).every((t) => t.id !== id))
  await rejects(b, 'accept_trade', { id }, 'trade_unavailable')
  assert.equal(await tradeWanting(a, y), id)
  await call(a, 'cancel_trade', { id })
})

test('ブロックした人が作った品を含む交換は一覧に出ず、自分の募集は取り消される', async () => {
  const blocked = await placeSet({ creator: await registeredUser() })
  const kept = await placeSet({ creator: await registeredUser() })
  const [me, other] = [await registeredUser(), await registeredUser()]
  for (const item of [kept.items[0], kept.items[1], blocked.items[0]]) {
    await giveItem(me, item.id)
    await giveItem(other, item.id)
  }
  await offer(other, blocked.items[0].id, kept.items[0].id)
  await offer(other, kept.items[0].id, blocked.items[1].id)
  await offer(other, kept.items[1].id, kept.items[2].id)
  await offer(me, kept.items[0].id, blocked.items[1].id)
  await offer(me, kept.items[1].id, kept.items[3].id)
  const ids = [...blocked.items, ...kept.items].map((i) => i.id)
  const listed = async () => (await trades(me)).filter((t) => ids.includes(t.give.id))
  assert.equal((await listed()).length, 5)

  await call(me, 'block_creator', { machine_id: blocked.id })
  assert.deepEqual(
    (await listed()).map((t) => [t.mine, t.want.id]),
    [
      [true, kept.items[3].id],
      [false, kept.items[2].id],
    ],
  )
  assert.equal((await itemOf(me, kept, kept.items[0].id)).offered, 0)
  // ほかの人の募集は、ほかの人には残る
  assert.equal((await trades(other)).filter((t) => t.mine && ids.includes(t.give.id)).length, 3)
})

test('2人が互いに出し合い、同時に応じ合うことを50回繰り返しても、固まらず総数が変わらない', async () => {
  const {
    set,
    users: [a, b],
    x,
    y,
  } = await traders()
  for (const item of [x, x]) await giveItem(a, item)
  for (const item of [y, y]) await giveItem(b, item)
  const before = await total(set)
  let [aItem, bItem] = [x, y]

  for (let round = 0; round < 50; round++) {
    await Promise.all([offer(a, aItem, bItem), offer(b, bItem, aItem)])
    const [fromA, fromB] = await Promise.all([tradeWanting(a, bItem), tradeWanting(b, aItem)])
    const results = await Promise.all([
      a.client.rpc('accept_trade', { id: fromB }),
      b.client.rpc('accept_trade', { id: fromA }),
    ])
    for (const { error } of results) assert.equal(error, null)
    ;[aItem, bItem] = [bItem, aItem]
  }
  assert.deepEqual(await total(set), before)
  assert.deepEqual(await holdings([a, b], set), [
    [2, 0, 0, 0],
    [0, 2, 0, 0],
  ])
})

test('匿名の利用者は、一覧は見られるが交換できない', async () => {
  const user = await anonymousUser()
  await trades(user)
  const id = randomUUID()
  await rejects(user, 'offer_trade', { give_item_id: id, want_item_id: id }, 'sign_in_required')
  await rejects(user, 'accept_trade', { id }, 'sign_in_required')
  await rejects(user, 'cancel_trade', { id }, 'sign_in_required')
})
