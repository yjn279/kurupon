import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  admin,
  anonymousUser,
  call,
  giveCoins,
  giveItem,
  placeSet,
  race,
  registeredUser,
  rejects,
  sql,
  type PlacedSet,
  type User,
} from './helpers.ts'

const me = (user: User) => call(user, 'my_state')
const roll = (user: User, set: PlacedSet, pay: 'free' | 'coin') => call(user, 'roll', { machine_id: set.id, pay })
const machineIds = async (user: User) => (await call<any[]>(user, 'list_machines')).map((m) => m.id)

/** 回された収益を、count 回分まとめて記録する */
async function earn(set: PlacedSet, count: number) {
  const rows = Array.from({ length: count }, () => ({ item_id: set.items[0].id, creator_yen: 40 }))
  assert.ifError((await admin.from('capsules').insert(rows)).error)
}

test('G15 コインで1回回されると40円。無料、運営の機械、Sandbox の人の回転は0円', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const official = await placeSet()
  const player = await registeredUser()
  await giveCoins(player, 2)
  await roll(player, set, 'free')
  assert.equal((await me(creator)).earnedYen, 0)
  await roll(player, set, 'coin')
  assert.deepEqual([(await me(creator)).earnedYen, (await me(creator)).payableYen], [40, 40])
  const capsule = await roll(player, official, 'coin')

  const sandbox = await registeredUser()
  await giveCoins(sandbox, 1)
  assert.ifError((await admin.from('purchases').update({ sandbox: true }).eq('user_id', sandbox.id)).error)
  await roll(sandbox, set, 'coin')

  assert.equal((await me(creator)).earnedYen, 40)
  const yen = await admin.from('capsules').select('creator_yen').eq('id', capsule.id).single()
  assert.equal(yen.data!.creator_yen, 0)

  assert.ifError((await admin.auth.admin.deleteUser(player.id)).error)
  assert.equal((await me(creator)).earnedYen, 40)
  await admin.from('capsules').delete().eq('id', capsule.id)
  await admin.from('sets').delete().eq('id', official.id)
})

test('G16 3,000円から申請でき、同時に5回申請しても記録は1件', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const args = { email: 'creator@example.com' }
  await earn(set, 74)
  assert.equal((await me(creator)).payableYen, 2960)
  await rejects(creator, 'request_payout', args, 'payout_too_small')

  await earn(set, 1)
  const result = await race(creator, Array.from({ length: 5 }, () => ['request_payout', args] as [string, typeof args]))
  assert.equal(result.succeeded, 1)
  assert.deepEqual(result.errors, Array(4).fill('payout_too_small'))
  const { data } = await admin.from('payouts').select('yen, email').eq('user_id', creator.id)
  assert.deepEqual(data, [{ yen: 3000, email: args.email }])
  const state = await me(creator)
  assert.deepEqual([state.earnedYen, state.payableYen], [3000, 0])
  await rejects(await anonymousUser(), 'request_payout', args, 'sign_in_required')
})

/** ログイン情報の番号。引き継ぎで、匿名の利用者本人である印になる */
async function sessionId(user: User): Promise<string> {
  const { data } = await user.client.auth.getSession()
  return JSON.parse(Buffer.from(data.session!.access_token.split('.')[1], 'base64url').toString()).session_id
}

const exists = (user: User) =>
  sql<{ count: number }>(`select count(*)::int as count from auth.users where id = '${user.id}'`)[0].count === 1

test('G19 匿名の持ち物が口座へ移り、匿名の利用者は消える', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const blocked = await placeSet({ creator: await registeredUser() })
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  const capsule = await roll(anonymous, set, 'free')
  await call(anonymous, 'block_creator', { machine_id: blocked.id })

  assert.equal(await call(account, 'adopt_anonymous', { session_id: await sessionId(anonymous) }), 0)
  assert.equal(exists(anonymous), false)
  assert.deepEqual((await call<any[]>(account, 'list_capsules')).map((c) => c.id), [capsule.id])
  assert.equal((await me(account)).freeRoll, false)
  assert.ok(!(await machineIds(account)).includes(blocked.id))
})

test('G19 同じ日に両方が無料を回していたら、匿名側のその1個だけ移らない', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  const older = await admin
    .from('capsules')
    .insert({ item_id: set.items[0].id, owner_id: anonymous.id, pulled_by: anonymous.id, free_on: '2020-01-01' })
    .select('id')
    .single()
  assert.ifError(older.error)
  const mine = await roll(account, set, 'free')
  const theirs = await roll(anonymous, set, 'free')

  assert.equal(await call(account, 'adopt_anonymous', { session_id: await sessionId(anonymous) }), 1)
  const ids = (await call<any[]>(account, 'list_capsules')).map((c) => c.id)
  assert.deepEqual(ids.sort(), [mine.id, older.data!.id].sort())
  const left = await admin.from('capsules').select('owner_id, pulled_by').eq('id', theirs.id).single()
  assert.deepEqual(left.data, { owner_id: null, pulled_by: null })
})

test('G19 番号が違う、または相手が匿名でなければ、何も起きない', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  const other = await registeredUser()
  await roll(anonymous, set, 'free')
  await roll(other, set, 'free')

  for (const session_id of [randomUUID(), anonymous.id, await sessionId(other), await sessionId(account)]) {
    assert.equal(await call(account, 'adopt_anonymous', { session_id }), 0)
  }
  assert.ok(exists(anonymous) && exists(other))
  assert.deepEqual(await call(account, 'list_capsules'), [])
  await rejects(anonymous, 'adopt_anonymous', { session_id: await sessionId(anonymous) }, 'sign_in_required')
})

async function deleteAccount(user: User, body: object = {}) {
  const { data, error } = await user.client.functions.invoke('delete-account', { body })
  return error ? { status: error.context.status, body: await error.context.json() } : { status: 200, body: data }
}
const revoked = async (): Promise<string[]> => (await fetch('http://127.0.0.1:8787/auth/revoked')).json()
const statusOf = async (id: string) => (await admin.from('sets').select('status').eq('id', id)).data![0]?.status

test('G20 退会すると、渡した品は残り、並んだ機械は下がり、ほかのセットと募集は消える', async () => {
  const leaver = await registeredUser()
  const friend = await registeredUser()
  const listed = await placeSet({ creator: leaver })
  const unlisted = await Promise.all(
    ['draft', 'pending', 'returned'].map((status) => placeSet({ creator: leaver, status })),
  )
  const other = await placeSet({ creator: await registeredUser() })
  const [x, y, z] = other.items.map((i) => i.id)
  await giveItem(leaver, x)
  await giveItem(leaver, x)
  await giveItem(friend, y)
  await call(leaver, 'offer_trade', { give_item_id: x, want_item_id: y })
  const traded = (await call<any[]>(friend, 'list_trades')).find((t) => t.give.id === x).id
  await call(friend, 'accept_trade', { id: traded })
  await call(leaver, 'offer_trade', { give_item_id: x, want_item_id: z })
  await giveCoins(leaver, 1)
  await earn(listed, 75)
  await call(leaver, 'request_payout', { email: 'leaver@example.com' })
  const payout = (await admin.from('payouts').select('id').eq('user_id', leaver.id).single()).data!.id

  const code = randomUUID()
  assert.deepEqual(await deleteAccount(leaver, { authorizationCode: code }), { status: 200, body: {} })
  assert.ok((await revoked()).includes(`refresh:${code}`))
  assert.equal(exists(leaver), false)

  assert.equal((await call<any[]>(friend, 'list_machines')).find((m) => m.id === other.id).items[0].owned, 1)
  assert.equal(await statusOf(listed.id), 'closed')
  for (const set of unlisted) assert.equal(await statusOf(set.id), undefined)
  assert.ok((await call<any[]>(friend, 'list_trades')).every((t) => t.want.id !== z))
  assert.equal(sql(`select id from public.trades where want_item_id = '${z}'`).length, 0)
  // 申請と購入の記録は、利用者との結びつきが無い形で残る
  const record = await admin.from('payouts').select('user_id, yen').eq('id', payout).single()
  assert.deepEqual(record.data, { user_id: null, yen: 3000 })
})

test('G20 Apple の取り消しに失敗したら、何も消さずにエラーになる', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'draft' })
  const unexpected = { status: 500, body: { error: 'unexpected' } }

  assert.deepEqual(await deleteAccount(user), { status: 400, body: { error: 'authorization_required' } })
  assert.deepEqual(await deleteAccount(user, { authorizationCode: '[交換失敗]' }), unexpected)
  assert.deepEqual(await deleteAccount(user, { authorizationCode: '[取消失敗]' }), unexpected)
  assert.ok(exists(user))
  assert.equal(await statusOf(set.id), 'draft')
})

test('匿名の利用者は、認可コードなしで退会できる', async () => {
  const user = await anonymousUser()
  const set = await placeSet({ creator: await registeredUser() })
  await roll(user, set, 'free')
  assert.deepEqual(await deleteAccount(user), { status: 200, body: {} })
  assert.equal(exists(user), false)
})
