// 呼び名と友だち
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { admin, anonymousUser, call, giveItem, placeSet, registeredUser, rejects, type User } from './helpers.ts'

type Nickname = { first: number; second: number; number: number }
const profile = (user: User) => call<{ nickname: Nickname }>(user, 'my_profile')
const text = ({ first, second, number }: Nickname) => `${first} ${second} ${number}`
const withdraw = async (user: User) => assert.ifError((await admin.rpc('delete_account_data', { user_id: user.id })).error)

test('呼び名は一度決まると変わらず、言葉を選び直せる。登録なしでは持てない', async () => {
  const user = await registeredUser()
  const { nickname } = await profile(user)
  assert.ok(nickname.first < 24 && nickname.second < 24 && nickname.number >= 10 && nickname.number <= 99)
  assert.deepEqual((await profile(user)).nickname, nickname)
  const chosen = (await call(user, 'set_nickname', { first: 3, second: 4 })).nickname
  assert.deepEqual([chosen.first, chosen.second], [3, 4])
  assert.deepEqual((await call(user, 'set_nickname', { first: 3, second: 4 })).nickname, chosen)
  assert.ok((await user.client.rpc('set_nickname', { first: 24, second: 0 })).error)

  const anonymous = await anonymousUser()
  await rejects(anonymous, 'my_profile', {}, 'sign_in_required')
  await rejects(anonymous, 'set_nickname', { first: 0, second: 0 }, 'sign_in_required')
})

test('同時に200人分を作っても、呼び名は重ならない', async () => {
  const users: User[] = []
  // 登録は少しずつ行い、呼び名は一斉に作る
  for (let i = 0; i < 20; i++) users.push(...(await Promise.all(Array.from({ length: 10 }, () => registeredUser()))))
  const names = await Promise.all(users.map(async (user) => text((await profile(user)).nickname)))
  assert.equal(new Set(names).size, 200)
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
  for (const answer of [await call(viewer, 'list_trades'), await profile(seller), await call(viewer, 'list_machines')])
    for (const user of [seller, viewer]) assert.ok(!JSON.stringify(answer).includes(user.id))

  await withdraw(seller)
  const { count } = await admin.from('profiles').select('*', { count: 'exact', head: true }).eq('user_id', seller.id)
  assert.equal(count, 0)
  await rejects(seller, 'my_profile', {}, 'sign_in_required')
})
