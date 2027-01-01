import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { promisify } from 'node:util'
import {
  admin,
  anonymousUser,
  call,
  execute,
  giveCoins,
  giveItem,
  placeSet,
  race,
  registeredUser,
  rejects,
  sql,
  until,
  type PlacedSet,
  type User,
  lookArgs,
  listedIds,
  machineOf,
} from './helpers.ts'

const me = (user: User) => call(user, 'my_state')
const roll = (user: User, set: PlacedSet, pay: 'free' | 'coin') => call(user, 'roll', { machine_id: set.id, pay })

/** README の SQL のうち、marker を含む物 */
const readmeSql = (marker: string) =>
  [...readFileSync('README.md', 'utf8').matchAll(/```sql\n([\s\S]*?)```/g)]
    .map((match) => match[1])
    .find((sql) => sql.includes(marker))!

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

test('買った人が退会しても、README の確認の問い合わせで返金した人の回転が分かる', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const buyer = await registeredUser()
  await giveCoins(buyer, 2)
  await roll(buyer, set, 'coin')
  await roll(buyer, set, 'coin')
  const refunded_at = new Date().toISOString()
  assert.ifError((await admin.from('purchases').update({ refunded_at }).eq('user_id', buyer.id)).error)
  assert.deepEqual(await deleteAccount(buyer, { authorizationCode: `${buyer.id}#${randomUUID()}` }), { status: 200, body: {} })

  const query = readmeSql('as buyer')
  assert.deepEqual(sql(query.replace('<申請者の user_id>', creator.id)), [{ buyer: buyer.id, rolls: 2, yen: 80 }])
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

test('保存期間が過ぎて README の手順でメールを消しても、振り込んだ分はもう一度申請できない', async () => {
  const creator = await registeredUser()
  await earn(await placeSet({ creator }), 75)
  const id = randomUUID()
  await rejects(creator, 'request_payout', { id, email: null }, 'invalid_email')
  await call(creator, 'request_payout', { id, email: 'creator@example.com' })
  assert.ifError((await admin.from('payouts').update({ paid_at: new Date().toISOString() }).eq('id', id)).error)

  execute(readmeSql('set email = null').replace('<申請の番号>', id))

  const { data } = await admin.from('payouts').select('yen, email').eq('id', id).single()
  assert.deepEqual(data, { yen: 3000, email: null })
  assert.equal((await me(creator)).payableYen, 0)
  await rejects(creator, 'request_payout', { email: 'creator@example.com' }, 'payout_too_small')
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
  // 両方が印を付けた品があっても移る
  for (const item of [set.items[0], set.items[1]]) await call(anonymous, 'set_want', { item_id: item.id, wanted: true })
  await call(account, 'set_want', { item_id: set.items[0].id, wanted: true })

  assert.equal(await call(account, 'adopt_anonymous', { session_id: await sessionId(anonymous) }), 0)
  assert.equal(exists(anonymous), false)
  assert.deepEqual((await call<any[]>(account, 'list_capsules')).map((c) => c.id), [capsule.id])
  // きょう匿名で使った1回は、口座の回数から引く
  assert.equal((await me(account)).freeRolls, 9)
  assert.ok(!(await listedIds(account)).includes(blocked.id))
  const items = (await machineOf(account, set.id)).items
  assert.deepEqual(items.filter((i: any) => i.wanted).map((i: any) => i.id), [set.items[0].id, set.items[1].id])
})

/** 匿名で count 回まわしてから、account へ引き継ぐ。返すのは引き継げなかった品の数 */
async function adoptAfter(account: User, set: PlacedSet, count: number) {
  const anonymous = await anonymousUser()
  for (let n = 0; n < count; n++) await roll(anonymous, set, 'free')
  return call(account, 'adopt_anonymous', { session_id: await sessionId(anonymous) })
}
const pulled = async (account: User) =>
  (await admin.from('capsules').select('free_on, free_no').eq('pulled_by', account.id).order('free_on')).data!

test('G19 初めての口座へは10個とも移り、続けて引き継ぐ2人目の同じ日の品は移らない', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const account = await registeredUser()
  assert.equal(await adoptAfter(account, set, 10), 0)
  assert.equal((await pulled(account)).length, 10)
  assert.equal((await me(account)).freeRolls, 0)
  assert.equal(await adoptAfter(account, set, 10), 10)
  assert.equal((await pulled(account)).length, 10)
})

test('G19 回した口座へは、口座が無料で回していない日の最初の1個だけが移る', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const account = await registeredUser()
  const anonymous = await anonymousUser()
  const row = (user: User, free_on: string, free_no: number) =>
    ({ item_id: set.items[0].id, owner_id: user.id, pulled_by: user.id, free_on, free_no })
  const inserted = await admin.from('capsules').insert([
    row(account, '2020-01-02', 1),
    ...['2020-01-01', '2020-01-02'].flatMap((day) => [1, 2, 3].map((n) => row(anonymous, day, n))),
  ])
  assert.ifError(inserted.error)

  assert.equal(await call(account, 'adopt_anonymous', { session_id: await sessionId(anonymous) }), 5)
  assert.deepEqual(await pulled(account), [
    { free_on: '2020-01-01', free_no: 1 },
    { free_on: '2020-01-02', free_no: 1 },
  ])
  // きょうは1個だけ移り、続けて引き継ぐ2人目の品は移らない
  assert.equal(await adoptAfter(account, set, 10), 9)
  assert.equal(await adoptAfter(account, set, 10), 10)
  assert.equal((await pulled(account)).length, 3)
})

test('G19 同じ日に両方が無料を回していたら、匿名側のその品は移らない', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  const older = await admin
    .from('capsules')
    .insert({ item_id: set.items[0].id, owner_id: anonymous.id, pulled_by: anonymous.id, free_on: '2020-01-01', free_no: 1 })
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

test('G19 匿名の利用者が回している最中に引き継いでも、互いに待ち合わない', async () => {
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  const session_id = await sessionId(anonymous)
  // roll と同じ順（利用者ごとのロック、利用者の行）に押さえ、間を空ける。
  // 間は、混んだ実行機で眠っている所を見つけられ、adopt_anonymous の制限時間（8秒）に収まる長さ
  const rolling = promisify(execFile)('node_modules/.bin/supabase', [
    'db',
    'query',
    `do $$ begin
      perform pg_advisory_xact_lock(hashtextextended('${anonymous.id}', 0));
      perform pg_sleep(5);
      perform from auth.users where id = '${anonymous.id}' for key share;
    end $$`,
    '--agent',
    'no',
  ], { timeout: 60_000 })
  const sleeping = `select 1 from pg_stat_activity where wait_event = 'PgSleep' and query like '%${anonymous.id}%'`
  await until(() => sql(sleeping).length > 0)

  const [adopted] = await Promise.all([account.client.rpc('adopt_anonymous', { session_id }), rolling])
  assert.ifError(adopted.error)
  assert.equal(exists(anonymous), false)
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
  await call(leaver, 'offer_trade', { id: randomUUID(), give_item_id: x, want_item_id: y })
  const traded = (await call<any[]>(friend, 'list_trades')).find((t) => t.give.id === x).id
  await call(friend, 'accept_trade', { id: traded })
  await call(leaver, 'offer_trade', { id: randomUUID(), give_item_id: x, want_item_id: z })
  await giveCoins(leaver, 1)
  await earn(listed, 75)
  await call(leaver, 'request_payout', { email: 'leaver@example.com' })
  const payout = (await admin.from('payouts').select('id').eq('user_id', leaver.id).single()).data!.id

  const code = `${leaver.id}#${randomUUID()}`
  assert.deepEqual(await deleteAccount(leaver, { authorizationCode: code }), { status: 200, body: {} })
  assert.ok((await revoked()).includes(`refresh:${code}`))
  assert.equal(exists(leaver), false)

  assert.equal((await machineOf(friend, other.id)).items[0].owned, 1)
  assert.equal(await statusOf(listed.id), 'closed')
  for (const set of unlisted) assert.equal(await statusOf(set.id), undefined)
  assert.ok((await call<any[]>(friend, 'list_trades')).every((t) => t.want.id !== z))
  assert.equal(sql(`select id from public.trades where want_item_id = '${z}'`).length, 0)
  // 申請の記録と下げた機械には、退会した人の番号が残る
  const record = await admin.from('payouts').select('user_id, yen').eq('id', payout).single()
  assert.deepEqual(record.data, { user_id: leaver.id, yen: 3000 })
  assert.equal((await admin.from('sets').select('creator_id').eq('id', listed.id).single()).data!.creator_id, leaver.id)
})

test('申請した人が退会しても、README の振り込み前の確認ができる', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const buyer = await registeredUser()
  await giveCoins(buyer, 1)
  await roll(buyer, set, 'coin')
  const refunded_at = new Date().toISOString()
  assert.ifError((await admin.from('purchases').update({ refunded_at }).eq('user_id', buyer.id)).error)
  await earn(set, 74)
  await call(creator, 'request_payout', { email: 'creator@example.com' })
  assert.deepEqual(await deleteAccount(creator, { authorizationCode: `${creator.id}#${randomUUID()}` }), { status: 200, body: {} })

  const [{ user_id }] = sql<{ user_id: string }>(`select user_id from public.payouts where user_id = '${creator.id}'`)
  assert.deepEqual(sql(readmeSql('as buyer').replace('<申請者の user_id>', user_id)), [{ buyer: buyer.id, rolls: 1, yen: 40 }])
})

test('退会の後は、残っているログインで申請も作り始めもできない', async () => {
  const creator = await registeredUser()
  await earn(await placeSet({ creator }), 75)
  await giveCoins(creator, 1)
  assert.deepEqual(await deleteAccount(creator, { authorizationCode: `${creator.id}#${randomUUID()}` }), { status: 200, body: {} })

  await rejects(creator, 'request_payout', { email: 'creator@example.com' }, 'sign_in_required')
  await rejects(creator, 'start_set', { id: randomUUID(), name: '屋台', ...lookArgs('#ff6644') }, 'sign_in_required')
  assert.equal(sql(`select id from public.payouts where user_id = '${creator.id}'`).length, 0)
  assert.equal(sql(`select id from public.sets where creator_id = '${creator.id}' and status <> 'closed'`).length, 0)
})

test('G20 Apple の取り消しに失敗したら、何も消さずにエラーになる', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'draft' })
  const unexpected = { status: 500, body: { error: 'unexpected' } }

  assert.deepEqual(await deleteAccount(user), { status: 400, body: { error: 'authorization_required' } })
  assert.deepEqual(await deleteAccount(user, { authorizationCode: `${user.id}#[交換失敗]` }), unexpected)
  assert.deepEqual(await deleteAccount(user, { authorizationCode: `${user.id}#[取消失敗]` }), unexpected)
  assert.ok(exists(user))
  assert.equal(await statusOf(set.id), 'draft')
})

test('別の Apple の口座の認可コードでは、許可も取り消さず、何も消さない', async () => {
  const user = await registeredUser()
  const code = `${randomUUID()}#${randomUUID()}`
  assert.deepEqual(await deleteAccount(user, { authorizationCode: code }), { status: 500, body: { error: 'unexpected' } })
  assert.ok(exists(user))
  assert.ok(!(await revoked()).includes(`refresh:${code}`))
})

// --- 5: 退会の途中に交換が入り込まない

test('退会と同時に交換に出し続けても、持ち主の無い募集は残らない', async () => {
  const wanted = await placeSet({ creator: await registeredUser() })
  for (let round = 0; round < 5; round++) {
    const user = await registeredUser()
    const set = await placeSet({ creator: await registeredUser() })
    for (const item of set.items) for (let i = 0; i < 25; i++) await giveItem(user, item.id)
    let leaving = true
    const offering = set.items.map(async (item) => {
      while (leaving) await user.client.rpc('offer_trade', { id: randomUUID(), give_item_id: item.id, want_item_id: wanted.items[0].id })
    })
    const code = `${user.id}#${randomUUID()}`
    try {
      assert.equal((await deleteAccount(user, { authorizationCode: code })).status, 200)
    } finally {
      leaving = false
    }
    await Promise.all(offering)
    assert.equal(
      sql(`select t.id from public.trades t join public.capsules c on c.id = t.capsule_id
           where t.completed_at is null and c.owner_id is null and t.want_item_id = '${wanted.items[0].id}'`).length,
      0,
    )
  }
})

test('匿名の利用者は、認可コードなしで退会できる', async () => {
  const user = await anonymousUser()
  const set = await placeSet({ creator: await registeredUser() })
  await roll(user, set, 'free')
  assert.deepEqual(await deleteAccount(user), { status: 200, body: {} })
  assert.equal(exists(user), false)
})
