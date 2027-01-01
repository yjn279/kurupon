import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  admin,
  anonymousUser,
  call,
  execute,
  giveItem,
  placeSet,
  race,
  registeredUser,
  rejects,
  sql,
  type PlacedSet,
  type User,
} from './helpers.ts'

const times = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value)

const trades = (user: User) => call<any[]>(user, 'list_trades')
const offer = (user: User, give: string, want: string, id: string = randomUUID()) =>
  call(user, 'offer_trade', { id, give_item_id: give, want_item_id: want })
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
  // 成立は、見たことにするまで出した人に残り、応じた人の一覧からは消える
  assert.equal((await trades(a)).find((t) => t.id === mine.id).done, true)
  assert.ok((await trades(b)).every((t) => t.id !== mine.id))
  await call(a, 'see_trade', { id: mine.id })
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
  assert.ifError((await admin.from('trades').insert(ids.map((capsule_id) => ({ id: randomUUID(), capsule_id, want_item_id: y, offered_by: b.id })))).error)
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
  await rejects(a, 'offer_trade', { id: randomUUID(), give_item_id: x, want_item_id: y }, 'trade_unavailable')
})

test('G8 シークレットは、手放すと名前が見えなくなる', async () => {
  const set = await placeSet({ creator: await registeredUser(), secret: 1 })
  const [a, b] = [await registeredUser(), await registeredUser()]
  const other = await placeSet({ creator: await registeredUser(), secret: 1 })
  const [wanted, secret] = [other.items[4], set.items[4]]
  await giveItem(a, secret.id)
  await giveItem(b, wanted.id)
  await offer(a, secret.id, wanted.id)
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
  const calls = times(3, [y, y, z]).flat().map(
    (want): [string, Record<string, unknown>] => ['offer_trade', { id: randomUUID(), give_item_id: x, want_item_id: want }],
  )
  const result = await race(a, calls)
  assert.equal(result.succeeded, 1)

  await giveItem(b, y)
  await offer(b, y, x)
  const id = (await trades(a)).find((t) => t.give.id === y && !t.mine && t.want.id === x)
  assert.equal(id.canAccept, false)
  await rejects(a, 'accept_trade', { id: id.id }, 'not_owned')

  await call(a, 'cancel_trade', { id: (await trades(a)).find((t) => t.mine && !t.done).id })
  await call(a, 'accept_trade', { id: id.id })
})

test('未開封の品、持っていない品、同じ品、並んでいない機械の品は出せない', async () => {
  const {
    users: [a],
    x,
    y,
  } = await traders()
  const closed = await placeSet({ creator: await registeredUser(), status: 'closed' })
  const args = (give: string, want: string) => ({ id: randomUUID(), give_item_id: give, want_item_id: want })

  await rejects(a, 'offer_trade', args(x, y), 'not_owned')
  await giveItem(a, x, { opened: false })
  await rejects(a, 'offer_trade', args(x, y), 'not_owned')
  await giveItem(a, x)
  await rejects(a, 'offer_trade', args(x, x), 'trade_unavailable')
  await rejects(a, 'offer_trade', args(x, closed.items[0].id), 'trade_unavailable')
  await rejects(a, 'offer_trade', args(x, randomUUID()), 'trade_unavailable')
  await giveItem(a, closed.items[0].id)
  await rejects(a, 'offer_trade', args(closed.items[0].id, y), 'trade_unavailable')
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
  await rejects(user, 'offer_trade', { id, give_item_id: id, want_item_id: id }, 'sign_in_required')
  await rejects(user, 'see_trade', { id }, 'sign_in_required')
  await rejects(user, 'accept_trade', { id }, 'sign_in_required')
  await rejects(user, 'cancel_trade', { id }, 'sign_in_required')
})

/** 一覧にある id の募集の [mine, done, 出した品, もらう品] */
const listed = async (user: User, id: string) =>
  (await trades(user)).filter((t) => t.id === id).map((t) => [t.mine, t.done, t.give.id, t.want.id])
const rows = (id: string) => sql<{ done: boolean }>(`select completed_at is not null as done from public.trades where id = '${id}'`)
/** 同時に10回送り直して、全部成功する */
const resend = async (user: User, fn: string, args: Record<string, unknown>) =>
  assert.deepEqual(await race(user, times(10, [fn, args] as [string, Record<string, unknown>])), { succeeded: 10, errors: [] })

test('G17 同じ番号で出し直しても、募集は1件', async () => {
  const { set, users: [a, b], x, y } = await traders()
  await giveItem(a, x)
  await giveItem(a, x)
  await giveItem(b, y)
  const id = randomUUID()
  const args = { id, give_item_id: x, want_item_id: y }
  await resend(a, 'offer_trade', args)
  await offer(a, x, y, id)
  assert.equal(rows(id).length, 1)
  assert.equal((await itemOf(a, set, x)).offered, 1)
  await rejects(b, 'offer_trade', { id, give_item_id: y, want_item_id: x }, 'trade_unavailable')

  // 成立した後に届いても、次の1個を出さない
  await call(b, 'accept_trade', { id })
  await resend(a, 'offer_trade', args)
  assert.deepEqual(rows(id), [{ done: true }])
  assert.equal((await itemOf(a, set, x)).offered, 0)

  // 取り消した募集の番号は残らないので、送り直すと改めて出る
  const next = randomUUID()
  await offer(a, x, y, next)
  await call(a, 'cancel_trade', { id: next })
  await offer(a, x, y, next)
  assert.deepEqual(rows(next), [{ done: false }])
})

test('G17 応じる、取り消すを送り直すと、最初と同じ結果になる', async () => {
  const { set, users: [a, b, c], x, y } = await traders(3)
  await giveItem(a, x)
  await giveItem(a, x)
  for (const user of [b, b, c]) await giveItem(user, y)
  const [id, open] = [randomUUID(), randomUUID()]
  await offer(a, x, y, id)
  await resend(b, 'accept_trade', { id })
  await call(b, 'accept_trade', { id })
  assert.deepEqual(await holdings([a, b], set), [
    [1, 1, 0, 0],
    [1, 1, 0, 0],
  ])
  await rejects(c, 'accept_trade', { id }, 'trade_unavailable')
  await rejects(a, 'accept_trade', { id }, 'trade_unavailable')
  for (const user of [a, b]) await rejects(user, 'cancel_trade', { id }, 'trade_unavailable')

  await offer(a, x, y, open)
  await rejects(b, 'cancel_trade', { id: open }, 'trade_unavailable')
  await resend(a, 'cancel_trade', { id: open })
  await call(a, 'cancel_trade', { id: open })
  await call(a, 'cancel_trade', { id: randomUUID() })
  await rejects(c, 'accept_trade', { id: open }, 'trade_unavailable')
  assert.deepEqual(rows(open), [])
})

test('G17 別の募集が同じ品で成立しても、募集ごとの結果は混ざらない', async () => {
  const { set, users: [a, b], x, y } = await traders()
  await giveItem(a, x)
  await giveItem(a, x)
  await giveItem(b, y)
  const [first, second] = [randomUUID(), randomUUID()]
  await offer(a, x, y, first)
  await offer(a, x, y, second)
  await call(b, 'accept_trade', { id: first })
  assert.equal((await itemOf(a, set, x)).offered, 1)
  await offer(a, x, y, second)
  assert.deepEqual(await listed(a, first), [[true, true, x, y]])
  assert.deepEqual(await listed(a, second), [[true, false, x, y]])
  await call(a, 'cancel_trade', { id: second })
})

test('成立は、出した人の一覧に、見たことにするまで出る', async () => {
  const { users: [a, b, c], x, y } = await traders(3)
  const z = (await placeSet({ creator: await registeredUser() })).items[0].id
  await giveItem(a, x)
  await giveItem(b, y)
  const id = randomUUID()
  await offer(a, x, y, id)
  await rejects(a, 'see_trade', { id }, 'trade_unavailable')
  await call(b, 'accept_trade', { id })

  assert.deepEqual(await listed(a, id), [[true, true, x, y]])
  assert.deepEqual(await listed(b, id), [])
  assert.deepEqual(await listed(c, id), [])
  // もらった品をまた出しても、お知らせは変わらない
  await offer(a, y, z)
  assert.deepEqual(await listed(a, id), [[true, true, x, y]])

  await rejects(b, 'see_trade', { id }, 'trade_unavailable')
  await call(a, 'see_trade', { id })
  await call(a, 'see_trade', { id })
  assert.deepEqual(await listed(a, id), [])
  await call(b, 'accept_trade', { id })
})

test('片方が退会しても、もう片方のお知らせと記録は残る', async () => {
  const { users: [a, b, c, d], x, y } = await traders(4)
  await giveItem(a, x)
  await giveItem(b, y)
  await giveItem(c, x)
  await giveItem(d, y)
  const [accepterLeaves, offererLeaves] = [randomUUID(), randomUUID()]
  await offer(a, x, y, accepterLeaves)
  await call(b, 'accept_trade', { id: accepterLeaves })
  await offer(c, x, y, offererLeaves)
  await call(d, 'accept_trade', { id: offererLeaves })

  for (const user of [b, c]) {
    assert.ifError((await admin.rpc('delete_account_data', { user_id: user.id })).error)
  }
  assert.deepEqual(await listed(a, accepterLeaves), [[true, true, x, y]])
  await call(a, 'see_trade', { id: accepterLeaves })
  await call(d, 'accept_trade', { id: offererLeaves })
  assert.deepEqual(await listed(d, offererLeaves), [])
  assert.deepEqual([...rows(accepterLeaves), ...rows(offererLeaves)], [{ done: true }, { done: true }])
})

/** 募集を表に直接入れる。出す1個は、出す人に持たせる */
const post = async (user: User, give: string, want: string) => {
  const id = randomUUID()
  const capsule_id = await giveItem(user, give)
  assert.ifError((await admin.from('trades').insert({ id, capsule_id, want_item_id: want, offered_by: user.id })).error)
  return id
}
const remove = async (ids: string[]) => assert.ifError((await admin.from('trades').delete().in('id', ids)).error)

test('ほしいの印は、登録なしでも持っていない品に付き、外せる', async () => {
  const set = await placeSet({ creator: await registeredUser(), secret: 1 })
  const user = await anonymousUser()
  const [plain, secret] = [set.items[0].id, set.items[4].id]
  const wanted = async () =>
    (await call<any[]>(user, 'list_machines')).find((m) => m.id === set.id).items.filter((i: any) => i.wanted).map((i: any) => i.id)
  for (const item_id of [plain, plain, secret]) await call(user, 'set_want', { item_id, wanted: true })
  assert.deepEqual(await wanted(), [plain, secret])
  // 影のシークレットに印を付けても、名前は返さない
  assert.ok(!JSON.stringify(await call(user, 'list_machines')).includes(set.items[4].name))
  for (const item_id of [plain, plain]) await call(user, 'set_want', { item_id, wanted: false })
  assert.deepEqual(await wanted(), [secret])
})

test('他人の募集は、応じられる、出る品がほしい物、渡す品が2個以上、新しい、の順', async () => {
  const set = await placeSet({ creator: await registeredUser(), standard: 8 })
  const [seller, viewer] = [await registeredUser(), await registeredUser()]
  const [wanted, plain, double, single, none] = set.items.map((i) => i.id)
  for (const item of [double, double, single]) await giveItem(viewer, item)
  await call(viewer, 'set_want', { item_id: wanted, wanted: true })
  // 望む順に出すので、新しい順とは逆になる。最後の2件は条件が同じで、新しいほうが先
  const ids: string[] = []
  for (const [give, want] of [
    [wanted, double],
    [wanted, single],
    [plain, double],
    [plain, single],
    [wanted, none],
    [plain, none],
    [plain, none],
  ])
    ids.push(await post(seller, give, want))
  const listed = (await trades(viewer)).map((t) => t.id).filter((id) => ids.includes(id))
  assert.deepEqual(listed, [...ids.slice(0, 5), ids[6], ids[5]])
  await remove(ids)
})

test('合う募集は、新しい101件より古くても、一覧の先頭に出る', async () => {
  const { users: [a, b], x, y } = await traders()
  const z = (await placeSet({ creator: await registeredUser() })).items[0].id
  await giveItem(a, y)
  await call(a, 'set_want', { item_id: x, wanted: true })
  const match = await post(b, x, y)
  const capsules = await Promise.all(Array.from({ length: 101 }, () => giveItem(b, x)))
  const others = capsules.map((capsule_id) => ({ id: randomUUID(), capsule_id, want_item_id: z, offered_by: b.id }))
  assert.ifError((await admin.from('trades').insert(others)).error)
  const listed = await trades(a)
  assert.equal(listed[0].id, match)
  assert.equal(listed.length, 100)
  await remove([match, ...others.map((t) => t.id)])
})

test('シークレット同士は交換でき、シークレットと定番の募集は作れない', async () => {
  const set = await placeSet({ creator: await registeredUser(), secret: 2 })
  const [a, b] = [await registeredUser(), await registeredUser()]
  const [plain, first, second] = [set.items[0].id, set.items[4].id, set.items[5].id]
  await giveItem(a, first)
  await giveItem(a, plain)
  await giveItem(b, second)
  for (const [give, want] of [
    [first, plain],
    [plain, second],
  ])
    await rejects(a, 'offer_trade', { id: randomUUID(), give_item_id: give, want_item_id: want }, 'trade_unavailable')
  const id = randomUUID()
  await offer(a, first, second, id)
  // 受け取った品が、名前つきで返る。送り直しても同じ
  const got = await call(b, 'accept_trade', { id })
  assert.deepEqual([got.id, got.owned, typeof got.name], [first, 1, 'string'])
  assert.deepEqual(await call(b, 'accept_trade', { id }), got)
  assert.deepEqual(await holdings([a, b], set), [
    [1, 0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1, 0],
  ])
})

test('移行は、シークレットと定番の募集を消し、出していた品はまた出せる', async () => {
  const set = await placeSet({ creator: await registeredUser(), secret: 1 })
  const user = await registeredUser()
  const [plain, other, secret] = [set.items[0].id, set.items[1].id, set.items[4].id]
  const mixed = [await post(user, plain, secret), await post(user, secret, plain)]
  const kept = await post(user, plain, other)
  const migration = readFileSync('supabase/migrations/20261229000009_wants.sql', 'utf8')
  execute(migration.match(/^delete from public\.trades t\nusing[^;]*;/m)![0])

  const left = (await trades(user)).filter((t) => t.mine).map((t) => t.id)
  assert.deepEqual(left, [kept])
  assert.ok(mixed.every((id) => !left.includes(id)))
  assert.equal((await itemOf(user, set, secret)).offered, 0)
  // 出していた定番も、シークレットも、手元にあって出し直せる
  assert.equal((await itemOf(user, set, secret)).owned, 1)
  await giveItem(user, plain)
  await offer(user, plain, other)
})
