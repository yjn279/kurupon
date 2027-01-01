// 作り手の収益と申請、退会の後の扱い、運営が渡すコイン
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  anonymousUser,
  call,
  deleteAccount,
  earn,
  giveCoins,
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
const leave = async (user: User & { sub: string }) =>
  assert.deepEqual(await deleteAccount(user, `${user.sub}#${randomUUID()}`), { status: 200, data: {} })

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
  await sql('UPDATE purchases SET sandbox = 1 WHERE user_id = ?', sandbox.id)
  await roll(sandbox, set, 'coin')

  assert.equal((await me(creator)).earnedYen, 40)
  assert.deepEqual(await sql('SELECT creator_yen FROM capsules WHERE id = ?', capsule.id), [{ creator_yen: 0 }])

  await leave(player)
  assert.equal((await me(creator)).earnedYen, 40)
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
  assert.deepEqual(await sql('SELECT yen, email FROM payouts WHERE user_id = ?', creator.id), [
    { yen: 3000, email: args.email },
  ])
  const state = await me(creator)
  assert.deepEqual([state.earnedYen, state.payableYen], [3000, 0])
  await rejects(await anonymousUser(), 'request_payout', args, 'sign_in_required')
})

test('宛先の形でないメールの申請は invalid_email で、記録は残らない', async () => {
  const creator = await registeredUser()
  await earn(await placeSet({ creator }), 75)
  for (const email of ['', 'creator', '@example.com', 'creator@', `a@${'b'.repeat(253)}`])
    await rejects(creator, 'request_payout', { email }, 'invalid_email')
  assert.deepEqual(await sql('SELECT id FROM payouts WHERE user_id = ?', creator.id), [])
})

test('退会の後は、残っているログインで申請も作り始めもできない', async () => {
  const creator = await registeredUser()
  await earn(await placeSet({ creator }), 75)
  await giveCoins(creator, 3)
  await leave(creator)

  await rejects(creator, 'request_payout', { email: 'creator@example.com' }, 'session_lost')
  await rejects(
    creator,
    'start_set',
    { id: randomUUID(), name: '屋台', color: '#ff6644', capsule_color: '#ff6644', shape: 'box' },
    'session_lost',
  )
  assert.deepEqual(await sql('SELECT id FROM payouts WHERE user_id = ?', creator.id), [])
  assert.deepEqual(await sql("SELECT id FROM sets WHERE creator_id = ? AND status <> 'closed'", creator.id), [])
})

test('コインは本登録の利用者にだけ渡せる。匿名と無い番号には渡せない', async () => {
  const grant = (userId: string) => sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 5, '試験')", userId)
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  await assert.rejects(grant(anonymous.id), /本登録の利用者だけ/)
  await assert.rejects(grant(randomUUID()), /本登録の利用者だけ/)
  await assert.rejects(grant(account.id.toUpperCase()), /本登録の利用者だけ/)
  assert.deepEqual(await sql('SELECT * FROM grants'), [])
  await grant(account.id)
  assert.equal((await me(account)).coins, 5)
})

test('付与の前後で、購入の記録と日ごとの数字は変わらず、残高だけが増える', async () => {
  // Sandbox で買った口座に付与する
  const owner = await registeredUser()
  await giveCoins(owner, 1)
  await sql('UPDATE purchases SET sandbox = 1 WHERE user_id = ?', owner.id)
  const records = async () => [
    await sql('SELECT * FROM purchases ORDER BY id'),
    await sql('SELECT * FROM daily_numbers ORDER BY day'),
  ]
  const before = await records()
  await sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 10000, '試験')", owner.id)
  assert.deepEqual(await records(), before)
  assert.equal((await me(owner)).coins, 10001)
})
