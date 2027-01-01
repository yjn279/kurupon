// 呼び名と友だち
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  anonymousUser,
  call,
  deleteAccount,
  giveItem,
  placeSet,
  post,
  registeredUser,
  rejects,
  sql,
  type User,
} from './helpers.ts'
import { readCode } from '../src/lib/model.ts'

type Nickname = { first: number; second: number; number: number }
const profile = (user: User) => call<{ nickname: Nickname }>(user, 'my_profile')
const withdraw = async (user: User & { sub: string }) => assert.equal((await deleteAccount(user, user.sub)).status, 200)
const count = async (table: string, userId: string) =>
  (await sql<{ count: number }>(`SELECT count(*) AS count FROM ${table} WHERE user_id = ?`, userId))[0].count

test('呼び名は一度決まると変わらず、言葉を選び直せる。登録なしでは持てない', async () => {
  const user = await registeredUser()
  const { nickname } = await profile(user)
  assert.ok(nickname.first < 24 && nickname.second < 24 && nickname.number >= 10 && nickname.number <= 99)
  assert.deepEqual((await profile(user)).nickname, nickname)
  const chosen = (await call(user, 'set_nickname', { first: 3, second: 4 })).nickname
  assert.deepEqual([chosen.first, chosen.second], [3, 4])
  assert.deepEqual((await call(user, 'set_nickname', { first: 3, second: 4 })).nickname, chosen)
  await rejects(user, 'set_nickname', { first: 24, second: 0 }, 'invalid_request')

  const anonymous = await anonymousUser()
  await rejects(anonymous, 'my_profile', {}, 'sign_in_required')
  await rejects(anonymous, 'set_nickname', { first: 0, second: 0 }, 'sign_in_required')
  assert.deepEqual(await call(anonymous, 'list_friends'), [])
  for (const [fn, args] of [
    ['add_friend', { code: '22222222' }],
    ['friend_shelf', { id: randomUUID() }],
    ['remove_friend', { id: randomUUID() }],
    ['block_friend', { id: randomUUID() }],
  ] as const)
    await rejects(anonymous, fn, args, 'sign_in_required')
})

test('募集を出すと呼び名が付き、ほかの人の募集にだけ出る。利用者の番号は返さない。退会で消える', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const [seller, viewer] = [await registeredUser(), await registeredUser()]
  const [x, y] = set.items.map((i) => i.id)
  await giveItem(seller, x)
  const id = randomUUID()
  await call(seller, 'offer_trade', { id, give_item_id: x, want_item_id: y })

  const seen = (await call<any[]>(viewer, 'list_trades')).find((t) => t.id === id)
  assert.deepEqual(seen.nickname, (await profile(seller)).nickname)
  assert.equal((await call<any[]>(seller, 'list_trades')).find((t) => t.id === id).nickname, null)
  for (const answer of [await call(viewer, 'list_trades'), await profile(seller), await call(viewer, 'list_machines'), await call(viewer, 'my_machines')])
    for (const user of [seller, viewer]) assert.ok(!JSON.stringify(answer).includes(user.id))

  await withdraw(seller)
  assert.equal(await count('profiles', seller.id), 0)
  await rejects(seller, 'my_profile', {}, 'session_lost')
})

const codeOf = async (user: User) => (await call<{ code: string }>(user, 'my_profile')).code
const enter = async (user: User, other: User) => call<{ friend: boolean }>(user, 'add_friend', { code: await codeOf(other) })
const friends = (user: User) => call<any[]>(user, 'list_friends')
const shelf = (user: User, id: string) => call<any>(user, 'friend_shelf', { id })
/** 互いに合言葉を入れて、相手の公開用の番号を返す */
async function befriend(a: User, b: User) {
  await enter(a, b)
  await enter(b, a)
  return [(await friends(a)).at(-1).id as string, (await friends(b)).at(-1).id as string]
}
const noneShown = (answer: unknown, ...users: User[]) => {
  for (const user of users) assert.ok(!JSON.stringify(answer).includes(user.id), 'ログインの番号は返さない')
}
const rows = async (a: User, b: User) =>
  (
    await sql(
      'SELECT 1 FROM friendships WHERE user_id IN (?, ?) AND friend_id IN (?, ?)',
      a.id,
      b.id,
      a.id,
      b.id,
    )
  ).length

test('片方だけでは待ち、互いに入れると友だちになって棚が見える。ほかの人には見えない', async () => {
  const set = await placeSet({ creator: await registeredUser(), secret: 2 })
  const [a, b, stranger] = [await registeredUser(), await registeredUser(), await registeredUser()]
  const [plain, mine, secret, shared] = [set.items[0], set.items[1], set.items[4], set.items[5]]
  for (const item of [plain, secret, shared]) await giveItem(b, item.id)
  await giveItem(b, mine.id, { opened: false })
  await giveItem(a, shared.id)
  await call(a, 'set_want', { item_id: plain.id, wanted: true })

  const code = await codeOf(b)
  assert.match(code, /^[2-9A-HJKMNP-Z]{8}$/)
  assert.deepEqual(await call(a, 'add_friend', { code: code.toLowerCase() }), { friend: false })
  const [waiting] = await friends(a)
  assert.equal(waiting.friend, false)
  assert.deepEqual(await friends(b), [])
  await rejects(a, 'friend_shelf', { id: waiting.id }, 'friend_unavailable')

  assert.deepEqual(await enter(b, a), { friend: true })
  assert.deepEqual(await enter(b, a), { friend: true })
  assert.deepEqual([(await friends(a))[0].friend, (await friends(b)).length], [true, 1])
  const seen = await shelf(a, waiting.id)
  const items = seen.machines.find((m: any) => m.id === set.id).items
  assert.deepEqual(items.map((i: any) => [i.id, i.name, i.owned, i.wanted]), [
    [plain.id, plain.name, 0, true],
    [secret.id, null, 0, false],
    [shared.id, shared.name, 1, false],
  ])
  assert.ok(!JSON.stringify(seen).includes(secret.name))
  noneShown([seen, await friends(a), await friends(b), await call(a, 'my_profile')], a, b)

  // 下げた機械の品は、友だちに見せない
  await sql("UPDATE sets SET status = 'closed' WHERE id = ?", set.id)
  assert.deepEqual((await shelf(a, waiting.id)).machines, [])

  // 番号を知っていても、友だちでない人は読めず、やめさせることもできない
  await rejects(stranger, 'friend_shelf', { id: waiting.id }, 'friend_unavailable')
  await call(stranger, 'remove_friend', { id: waiting.id })
  assert.deepEqual(await friends(stranger), [])
  assert.equal(await rows(a, b), 2)

  await call(a, 'remove_friend', { id: waiting.id })
  await call(a, 'remove_friend', { id: waiting.id })
  assert.deepEqual([await friends(a), await friends(b)], [[], []])
  await rejects(a, 'friend_shelf', { id: waiting.id }, 'friend_unavailable')
})

test('ブロックすると友だちでなくなり、どちらから入れても友だちにならず、募集は互いに出ず応じられない', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const [a, b] = [await registeredUser(), await registeredUser()]
  const [x, y] = set.items.map((i) => i.id)
  for (const user of [a, b]) for (const item of [x, y]) await giveItem(user, item)
  const [bId] = await befriend(a, b)
  const [fromA, fromB] = [randomUUID(), randomUUID()]
  await call(a, 'offer_trade', { id: fromA, give_item_id: x, want_item_id: y })
  await call(b, 'offer_trade', { id: fromB, give_item_id: x, want_item_id: y })

  await call(a, 'block_friend', { id: bId })
  await call(a, 'block_friend', { id: bId })
  assert.deepEqual([await friends(a), await friends(b)], [[], []])
  await rejects(a, 'add_friend', { code: await codeOf(b) }, 'code_unavailable')
  await rejects(b, 'add_friend', { code: await codeOf(a) }, 'code_unavailable')
  assert.equal(await rows(a, b), 0)
  for (const [viewer, hidden] of [
    [a, fromB],
    [b, fromA],
  ] as const) {
    assert.ok((await call<any[]>(viewer, 'list_trades')).every((t) => t.id !== hidden))
    await rejects(viewer, 'accept_trade', { id: hidden, give_item_id: x, want_item_id: y }, 'trade_unavailable')
  }
})

test('機械の作った人をブロックしても友だちでなくなり、ブロックした人の機械の品は友だちの棚に出ない', async () => {
  const [creator, a, b] = [await registeredUser(), await registeredUser(), await registeredUser()]
  const hidden = await placeSet({ creator })
  const own = await placeSet({ creator: b })
  const kept = await placeSet({ creator: await registeredUser() })
  for (const set of [hidden, own, kept]) await giveItem(b, set.items[0].id)
  const [bId] = await befriend(a, b)
  await call(a, 'block_creator', { machine_id: hidden.id })
  const ids = (await shelf(a, bId)).machines.map((m: any) => m.id)
  assert.ok(ids.includes(kept.id) && ids.includes(own.id) && !ids.includes(hidden.id))

  await call(a, 'block_creator', { machine_id: own.id })
  assert.deepEqual([await friends(a), await friends(b)], [[], []])
  await rejects(a, 'friend_shelf', { id: bId }, 'friend_unavailable')
})

test('退会すると、呼び名、合言葉、友だち、ほしいの印が消え、相手の一覧からも消える', async () => {
  const set = await placeSet()
  const [a, b] = [await registeredUser(), await registeredUser()]
  const [bId] = await befriend(a, b)
  const code = await codeOf(b)
  await call(b, 'set_want', { item_id: set.items[0].id, wanted: true })
  await withdraw(b)

  assert.deepEqual(await friends(a), [])
  await rejects(a, 'friend_shelf', { id: bId }, 'friend_unavailable')
  await rejects(a, 'block_friend', { id: bId }, 'friend_unavailable')
  await rejects(a, 'add_friend', { code }, 'code_unavailable')
  for (const table of ['profiles', 'wants', 'friendships']) assert.equal(await count(table, b.id), 0)
  await rejects(b, 'add_friend', { code: await codeOf(a) }, 'session_lost')
})

test('追加とブロックが重なっても、片向きの関係は残らない', async () => {
  for (let round = 0; round < 10; round++) {
    const [a, b] = [await registeredUser(), await registeredUser()]
    const [bId] = await befriend(a, b)
    const code = await codeOf(a)
    await Promise.all([
      post('/rpc/block_friend', { token: a.token, body: { id: bId } }),
      post('/rpc/add_friend', { token: b.token, body: { code } }),
    ])
    assert.equal(await rows(a, b), 0)
  }
})

test('無い、自分の、ブロックした相手とされた相手の合言葉は、返事が同じで、何も残らない', async () => {
  const [me, blockedByMe, blockingMe, stranger] = [
    await registeredUser(),
    await registeredUser(),
    await registeredUser(),
    await registeredUser(),
  ]
  const codes = [await codeOf(me), await codeOf(blockedByMe), await codeOf(blockingMe), await codeOf(stranger)]
  for (const [user, creator] of [
    [me, blockedByMe],
    [blockingMe, me],
  ])
    await sql('INSERT INTO blocks (user_id, creator_id) VALUES (?, ?)', user.id, creator.id)
  const answers = []
  for (const code of ['22222222', codes[0], codes[1], codes[2]])
    answers.push(await post('/rpc/add_friend', { token: me.token, body: { code } }))
  for (const answer of answers) assert.deepEqual(answer, { status: 400, data: { error: 'code_unavailable' } })
  assert.equal(await count('friendships', me.id), 0)

  // 呼び名の無い人が外しても、呼び名は残らない
  const newcomer = await registeredUser()
  await rejects(newcomer, 'add_friend', { code: '22222222' }, 'code_unavailable')
  assert.equal(await count('profiles', newcomer.id), 0)

  // 他人の合言葉は、どの返事にも出ない
  await enter(stranger, me)
  await enter(me, stranger)
  const [friend] = await friends(me)
  const seen = JSON.stringify([
    await call(me, 'my_profile'),
    await friends(me),
    await shelf(me, friend.id),
    await call(me, 'list_trades'),
  ])
  for (const code of codes.slice(1)) assert.ok(!seen.includes(code))
})

test('合言葉は、貼り付けた文や全角からも読み取る', () => {
  assert.equal(readCode('くるポンの合言葉は KAERU234 です。「こうかん」の「友だち」に入れてね。'), 'KAERU234')
  assert.equal(readCode(' ｋａｅｒｕ２３４ '), 'KAERU234')
  assert.equal(readCode('みじかい'), 'みじかい')
})
