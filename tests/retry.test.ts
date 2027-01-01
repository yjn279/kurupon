// コインや回数を使う関数は、同じ番号で送り直しても1回分しか使わない
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  admin,
  anonymousUser,
  call,
  giveCoins,
  placeSet,
  race,
  registeredUser,
  rejects,
  type PlacedSet,
  type User,
  lookArgs,
} from './helpers.ts'

const coins = async (user: User) => (await call(user, 'my_state')).coins
const rows = async (table: string, column: string, user: User) => {
  const { data, error } = await admin.from(table).select('id').eq(column, user.id)
  assert.ifError(error)
  return data!.map(({ id }) => id as string)
}
/** 同時に10回送って、全部成功する */
const send10 = async (user: User, fn: string, args: Record<string, unknown>) => {
  const calls = Array.from({ length: 10 }, () => [fn, args] as [string, Record<string, unknown>])
  assert.deepEqual(await race(user, calls), { succeeded: 10, errors: [] })
}

test('roll は、同じ番号なら何も引かず同じカプセルを返す', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: await registeredUser() })
  const other = await placeSet()
  await giveCoins(user, 2)
  for (const pay of ['free', 'coin']) {
    const args = { id: randomUUID(), machine_id: set.id, pay }
    await send10(user, 'roll', args)
    const capsule = await call(user, 'roll', args)
    assert.equal(capsule.id, args.id)
    // 中身の違う送り直しも、最初の結果
    assert.deepEqual(await call(user, 'roll', { ...args, machine_id: other.id }), capsule)
  }
  assert.equal(await coins(user), 1)
  assert.equal((await call(user, 'my_state')).freeRolls, 9)
  assert.equal((await rows('capsules', 'pulled_by', user)).length, 2)
})

test('roll は、コインを使い切り機械が下がった後に届いても、最初の結果を返す', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: await registeredUser() })
  await giveCoins(user, 1)
  const args = { id: randomUUID(), machine_id: set.id, pay: 'coin' }
  const first = await call(user, 'roll', args)
  await call(user, 'open_capsule', { capsule_id: first.id })
  assert.ifError((await admin.from('sets').update({ status: 'closed' }).eq('id', set.id)).error)
  assert.deepEqual(await call(user, 'roll', args), first)
  assert.equal(await coins(user), 0)
})

test('start_set は、同じ番号なら引かずに成功する', async () => {
  const user = await registeredUser()
  await giveCoins(user, 3)
  const name = 'せっと'
  await call(user, 'start_set', { name, ...lookArgs() })
  const args = { id: randomUUID(), name, ...lookArgs() }
  await send10(user, 'start_set', args)
  await call(user, 'start_set', { ...args, name: 'べつの名前' })
  assert.equal(await coins(user), 0)
  assert.equal((await rows('sets', 'creator_id', user)).length, 2)
})

/** 40円の収益を count 回分 */
async function earn(set: PlacedSet, count: number) {
  const row = { item_id: set.items[0].id, creator_yen: 40 }
  assert.ifError((await admin.from('capsules').insert(Array.from({ length: count }, () => row))).error)
}

test('request_payout は、同じ番号なら増やさず、最初に記録した額を返す', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  await earn(set, 75)
  const args = { id: randomUUID(), email: 'creator@example.com' }
  await send10(creator, 'request_payout', args)
  // 次の申請ができる額になった後に届いても、増えない
  await earn(set, 100)
  assert.equal(await call(creator, 'request_payout', args), 3000)
  assert.deepEqual(await rows('payouts', 'user_id', creator), [args.id])
  assert.equal((await call(creator, 'my_state')).payableYen, 4000)
  // 別の申請が後から入っても、番号ごとの額は変わらない
  const next = { ...args, id: randomUUID() }
  assert.equal(await call(creator, 'request_payout', next), 4000)
  assert.equal(await call(creator, 'request_payout', args), 3000)
  assert.equal(await call(creator, 'request_payout', next), 4000)
})

test('ほかの利用者の番号は断り、何も使わず、中身も返さない', async () => {
  const [owner, other] = [await registeredUser(), await registeredUser()]
  const set = await placeSet({ creator: owner })
  await earn(set, 75)
  await giveCoins(owner, 3)
  await giveCoins(other, 2)
  const [capsule, machine, payout] = [randomUUID(), randomUUID(), randomUUID()]
  await call(owner, 'roll', { id: capsule, machine_id: set.id, pay: 'free' })
  await call(owner, 'start_set', { id: machine, name: 'せっと', ...lookArgs() })
  await call(owner, 'request_payout', { id: payout, email: 'owner@example.com' })

  for (const user of [other, await anonymousUser()]) {
    await rejects(user, 'roll', { id: capsule, machine_id: set.id, pay: 'free' }, 'machine_unavailable')
    assert.deepEqual(await rows('capsules', 'pulled_by', user), [])
  }
  await rejects(other, 'start_set', { id: machine, name: 'せっと', ...lookArgs() }, 'invalid_set')
  await rejects(other, 'request_payout', { id: payout, email: 'other@example.com' }, 'payout_too_small')
  assert.equal(await coins(other), 2)
  assert.deepEqual(await rows('sets', 'creator_id', other), [])
})
