// Apple でサインイン、匿名の持ち物の引き継ぎ、退会。identity token と認可コードは代役が扱う
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test, type TestContext } from 'node:test'
import { jstDate } from '../server/rules.ts'
import { hold, identityToken } from '../scripts/store.ts'
import { startServer } from '../scripts/workerd.ts'
import {
  anonymousUser,
  call,
  deleteAccount,
  giveCoins,
  giveItem,
  listedIds,
  placeSet,
  post,
  registeredUser,
  rejects,
  server,
  sql,
  store,
  tokenHash,
  type PlacedSet,
  type User,
} from './helpers.ts'

/** 記録に出てはいけない値。最後の試験で調べる */
const secrets: string[] = [store.vars.APPLE_PRIVATE_KEY.split('\n')[1]]

const nonceFor = async (user: User, url?: URL): Promise<string> => {
  const { status, data } = await post('/auth/nonce', { token: user.token, url })
  assert.equal(status, 200)
  return data.nonce
}
const apple = (user: User, token: string, url?: URL) => {
  secrets.push(user.token, token)
  return post('/auth/apple', { token: user.token, body: { identityToken: token }, url })
}
/** nonce を受け取り、代役の identity token で確かめる */
const requestSignIn = async (user: User, sub: string) => apple(user, identityToken({ sub, nonce: await nonceFor(user) }))

async function signIn(user: User, sub: string): Promise<{ user: User; leftBehind: number }> {
  const { status, data } = await requestSignIn(user, sub)
  assert.equal(status, 200, data?.error)
  const id = await ownerOf(data.token)
  return { user: { id: id!, token: data.token }, leftBehind: data.leftBehind }
}

const ownerOf = async (token: string) =>
  (await sql<{ id: string }>('SELECT user_id AS id FROM sessions WHERE token_hash = ?', tokenHash(token)))[0]?.id
const userRow = async (id: string) =>
  (await sql<{ apple_sub: string | null; nonce: string | null }>('SELECT apple_sub, nonce FROM users WHERE id = ?', id))[0]
const usersWith = async (sub: string) => await sql<{ id: string }>('SELECT id FROM users WHERE apple_sub = ?', sub)
const roll = (user: User, set: PlacedSet) => call(user, 'roll', { machine_id: set.id, pay: 'free' })
const me = (user: User) => call(user, 'my_state')
const newSet = async () => placeSet({ creator: await registeredUser() })

/** 回した記録を足す。daysAgo 日前の日本の正午の、その日の no 回目の無料 */
async function pulledOn(user: User, set: PlacedSet, daysAgo: number, no = 1): Promise<string> {
  const id = randomUUID()
  const day = jstDate(new Date(Date.now() - daysAgo * 86_400_000).toISOString())
  await sql(
    'INSERT INTO capsules (id, item_id, owner_id, pulled_by, created_at, free_on, free_no) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    set.items[0].id,
    user.id,
    user.id,
    `${day}T03:00:00.000Z`,
    day,
    no,
  )
  return id
}
const pulled = async (user: User) =>
  (await sql<{ id: string }>('SELECT id FROM capsules WHERE pulled_by = ? AND owner_id = ?', user.id, user.id)).map(
    ({ id }) => id,
  )

/** 表の全部の行 */
async function snapshot(from = sql) {
  const tables = await from<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name",
  )
  return Object.fromEntries(
    await Promise.all(tables.map(async ({ name }) => [name, await from(`SELECT * FROM ${name} ORDER BY rowid`)])),
  )
}

/** 公開鍵を覚えていない状態にして、公開鍵の返事を止める。依頼が Apple を待っている間を作る */
async function holdKeys() {
  await server.restart()
  return hold('GET /auth/keys')
}
// 同じ公開鍵を待つ依頼は1回の取得を共にするので、後の依頼が届くまで少し待つ
const arrive = () => new Promise((resolve) => setTimeout(resolve, 300))

/** 接続先か秘密の値を替えた別のサーバー */
async function otherServer(t: TestContext, vars: Record<string, string>) {
  const other = await startServer({ vars })
  t.after(() => other.close())
  const { data } = await post('/auth/anonymous', { url: other.url })
  const [{ id }] = await other.sql<{ id: string }>('SELECT user_id AS id FROM sessions')
  return { ...other, user: { id, token: data.token as string } }
}

after(() => {
  const logs = server.logs().join('\n')
  for (const secret of secrets) assert.ok(!logs.includes(secret), '記録に秘密の値やトークンが出ています')
})

// --- サインイン

test('初めてのサインインは、今の匿名を本登録にする。トークンは同じ', async () => {
  const user = await anonymousUser()
  assert.equal((await me(user)).anonymous, true)
  const sub = randomUUID()
  const signedIn = await signIn(user, sub)
  assert.deepEqual([signedIn.user, signedIn.leftBehind], [user, 0])
  assert.equal((await me(user)).anonymous, false)
  assert.deepEqual(await userRow(user.id), { apple_sub: sub, nonce: null })
})

test('サインインの入口は、トークンが無いか知らなければ何もしない', async () => {
  const unknown = { id: randomUUID(), token: 'a'.repeat(64) }
  for (const path of ['/auth/nonce', '/auth/apple', '/account/delete']) {
    assert.deepEqual(await post(path), { status: 401, data: { error: 'sign_in_required' } }, path)
    assert.deepEqual(await post(path, { token: unknown.token }), { status: 401, data: { error: 'session_lost' } }, path)
  }
  const user = await anonymousUser()
  for (const body of [{}, { identityToken: 1 }])
    assert.deepEqual(await post('/auth/apple', { token: user.token, body }), {
      status: 400,
      data: { error: 'invalid_request' },
    })
})

test('identity token の署名、発行者、宛先、期限、nonce のどれが違っても、サインインできない', async () => {
  const user = await anonymousUser()
  const sub = randomUUID()
  const claims = { sub, nonce: await nonceFor(user) }
  const past = Math.floor(Date.now() / 1000) - 60
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const valid = identityToken(claims)
  const wrong: Record<string, string> = {
    別の鍵の署名: identityToken(claims, { key: other }),
    知らない鍵の番号: identityToken(claims, { key: other, kid: 'OTHER' }),
    書き換えた中身: valid.replace(/\.[^.]+\./, `.${identityToken({ ...claims, sub: 'x' }).split('.')[1]}.`),
    署名なし: identityToken(claims, { alg: 'none' }),
    公開鍵を使った共通鍵の署名: identityToken(claims, { alg: 'HS256' }),
    別の発行者: identityToken({ ...claims, iss: 'https://example.com' }),
    別のアプリ宛て: identityToken({ ...claims, aud: 'com.example.other' }),
    期限切れ: identityToken({ ...claims, exp: past }),
    期限が無い: identityToken({ ...claims, exp: undefined }),
    別の値のnonce: identityToken({ ...claims, nonce: randomUUID() }),
    nonceが無い: identityToken({ ...claims, nonce: undefined }),
    利用者番号が無い: identityToken({ ...claims, sub: undefined }),
    形が違う: 'abc',
  }
  for (const [name, token] of Object.entries(wrong)) {
    assert.deepEqual(await apple(user, token), { status: 400, data: { error: 'apple_invalid' } }, name)
    assert.deepEqual(await userRow(user.id), { apple_sub: null, nonce: claims.nonce }, name)
  }
  // 違う点が1つも無ければ通る
  assert.equal((await apple(user, valid)).status, 200)
  assert.equal((await userRow(user.id)).apple_sub, sub)
})

test('nonce は10分で切れ、一度で消える。ほかの利用者の nonce と、取り直す前の nonce は使えない', async () => {
  const [user, other] = [await anonymousUser(), await anonymousUser()]
  const sub = randomUUID()
  const refused = async (who: User, token: string) =>
    assert.deepEqual(await apple(who, token), { status: 400, data: { error: 'apple_invalid' } })

  // nonce を受け取っていない
  await refused(user, identityToken({ sub, nonce: randomUUID() }))

  const old = identityToken({ sub, nonce: await nonceFor(user) })
  const token = identityToken({ sub, nonce: await nonceFor(user) })
  await refused(user, old)
  await refused(other, token)

  const [{ minutes }] = await sql<{ minutes: number }>(
    "SELECT round((julianday(nonce_expires_at) - julianday('now')) * 1440) AS minutes FROM users WHERE id = ?",
    user.id,
  )
  assert.equal(minutes, 10)
  await sql('UPDATE users SET nonce_expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), user.id)
  await refused(user, token)

  const fresh = identityToken({ sub, nonce: await nonceFor(user) })
  assert.equal((await apple(user, fresh)).status, 200)
  await refused(user, fresh)
})

test('公開鍵が取れなければ、通さずに失敗する', async (t) => {
  // つながらない接続先と、公開鍵を返さない接続先
  for (const APPLE_ID_URL of ['http://127.0.0.1:1', `${store.url}/nothing`]) {
    const other = await otherServer(t, { ...store.vars, APPLE_ID_URL })
    const token = identityToken({ sub: randomUUID(), nonce: await nonceFor(other.user, other.url) })
    assert.equal((await apple(other.user, token, other.url)).status, 500)
    assert.deepEqual(await other.sql('SELECT apple_sub FROM users'), [{ apple_sub: null }])
  }
})

test('鍵の番号の無いトークンと、知らない必須の項目があるトークンは apple_invalid', async (t) => {
  // Apple は公開鍵を複数並べる
  const { keys } = (await (await fetch(`${store.url}/auth/keys`)).json()) as { keys: object[] }
  const apple = createServer((_, response) =>
    response.setHeader('Content-Type', 'application/json').end(JSON.stringify({ keys: [...keys, { ...keys[0], kid: 'next' }] })),
  )
  await new Promise<void>((listening) => apple.listen(0, '127.0.0.1', listening))
  t.after(() => void apple.close())
  const other = await otherServer(t, { ...store.vars, APPLE_ID_URL: `http://127.0.0.1:${(apple.address() as AddressInfo).port}` })

  const [, claims, signature] = identityToken({ sub: 'subject', nonce: 'n' }).split('.')
  for (const header of [{ alg: 'RS256' }, { alg: 'RS256', kid: 'next', crit: ['x'], x: 1 }]) {
    const token = `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${claims}.${signature}`
    const reply = await post('/auth/apple', { token: other.user.token, body: { identityToken: token }, url: other.url })
    assert.deepEqual(reply, { status: 400, data: { error: 'apple_invalid' } }, JSON.stringify(header))
  }
})

// --- 引き継ぎ

test('匿名の持ち物が口座へ移り、匿名の利用者は消える。消えた匿名のトークンでは何もできない', async () => {
  const set = await newSet()
  const blocked = await newSet()
  const sub = randomUUID()
  const account = (await signIn(await anonymousUser(), sub)).user
  const anonymous = await anonymousUser()
  const capsule = await roll(anonymous, set)
  await call(anonymous, 'block_creator', { machine_id: blocked.id })
  // 両方が印を付けた品があっても移る
  for (const item of [set.items[0], set.items[1]]) await call(anonymous, 'set_want', { item_id: item.id, wanted: true })
  await call(account, 'set_want', { item_id: set.items[0].id, wanted: true })

  const signedIn = await signIn(anonymous, sub)
  assert.equal(signedIn.leftBehind, 0)
  assert.equal(signedIn.user.id, account.id)
  assert.ok(signedIn.user.token !== anonymous.token && signedIn.user.token !== account.token)
  assert.equal(await userRow(anonymous.id), undefined)
  assert.equal(await ownerOf(anonymous.token), undefined)
  // 別の端末のトークンも、新しいトークンも、同じ利用者
  for (const user of [account, signedIn.user])
    assert.deepEqual((await call<any[]>(user, 'list_capsules')).map((c) => c.id), [capsule.id])
  // きょう匿名で使った1回は、口座の回数から引く
  assert.equal((await me(account)).freeRolls, 9)
  assert.ok(!(await listedIds(account)).includes(blocked.id))
  const { items } = await call(account, 'get_machine', { machine_id: set.id })
  assert.deepEqual(items.filter((i: any) => i.wanted).map((i: any) => i.id), [set.items[0].id, set.items[1].id])

  const before = await snapshot()
  for (const path of ['/rpc/my_state', '/rpc/roll', '/auth/nonce', '/auth/apple', '/account/delete'])
    assert.deepEqual(
      await post(path, { token: anonymous.token, body: { id: randomUUID(), machine_id: set.id, pay: 'free' } }),
      { status: 401, data: { error: 'session_lost' } },
      path,
    )
  assert.deepEqual(await snapshot(), before)
})

/** 匿名で count 回まわしてから、sub の口座へ引き継ぐ */
async function adoptAfter(sub: string, set: PlacedSet, count: number) {
  const anonymous = await anonymousUser()
  for (let n = 0; n < count; n++) await roll(anonymous, set)
  return signIn(anonymous, sub)
}

test('初めての口座へは10個とも移り、続けて引き継ぐ2人目の同じ日の品は移らない', async () => {
  const set = await newSet()
  const sub = randomUUID()
  const account = (await signIn(await anonymousUser(), sub)).user
  assert.equal((await adoptAfter(sub, set, 10)).leftBehind, 0)
  assert.equal((await pulled(account)).length, 10)
  assert.equal((await me(account)).freeRolls, 0)
  assert.equal((await adoptAfter(sub, set, 10)).leftBehind, 10)
  assert.equal((await pulled(account)).length, 10)
})

test('回した口座へは、口座が無料で回していない日の最初の1個だけが移る', async () => {
  const set = await newSet()
  const account = await registeredUser()
  const anonymous = await anonymousUser()
  const kept = await pulledOn(account, set, 5)
  const older: string[] = []
  for (const day of [6, 5]) for (const no of [1, 2, 3]) older.push(await pulledOn(anonymous, set, day, no))

  assert.equal((await signIn(anonymous, account.sub)).leftBehind, 5)
  assert.deepEqual((await pulled(account)).sort(), [kept, older[0]].sort())
  // 残った品は、持ち主も回した人も空になる
  assert.deepEqual(
    await sql('SELECT DISTINCT owner_id, pulled_by FROM capsules WHERE id IN (?, ?, ?, ?, ?)', ...older.slice(1)),
    [{ owner_id: null, pulled_by: null }],
  )
  // きょうは1個だけ移り、続けて引き継ぐ2人目の品は移らない
  assert.equal((await adoptAfter(account.sub, set, 10)).leftBehind, 9)
  assert.equal((await adoptAfter(account.sub, set, 10)).leftBehind, 10)
  assert.equal((await pulled(account)).length, 3)
})

test('同じ日に両方が無料を回していたら、匿名側のその品は移らない', async () => {
  const set = await newSet()
  const anonymous = await anonymousUser()
  const account = await registeredUser()
  const older = await pulledOn(anonymous, set, 7)
  const mine = await roll(account, set)
  const theirs = await roll(anonymous, set)

  assert.equal((await signIn(anonymous, account.sub)).leftBehind, 1)
  const ids = (await call<any[]>(account, 'list_capsules')).map((c) => c.id)
  assert.deepEqual(ids.sort(), [mine.id, older].sort())
  assert.deepEqual(await sql('SELECT owner_id, pulled_by FROM capsules WHERE id = ?', theirs.id), [
    { owner_id: null, pulled_by: null },
  ])
})

test('引き継いだ後の日の数え方は、移った回の日を含める', async () => {
  const set = await newSet()
  // まだ回していない口座は、匿名の初めての日から数える。きょうは4日目で3回
  const fresh = (await signIn(await anonymousUser(), randomUUID())).user
  const freshSub = (await userRow(fresh.id)).apple_sub!
  const first = await anonymousUser()
  await pulledOn(first, set, 3)
  assert.equal((await me(fresh)).freeRolls, 10)
  await signIn(first, freshSub)
  assert.deepEqual(pick(await me(fresh)), { freeRolls: 3, stamps: 1 })

  // きょう初めて回した口座は、移った2日前が1日目になる。きょうは3日目の5回で、1回使っている
  const account = await registeredUser()
  await roll(account, set)
  assert.deepEqual(pick(await me(account)), { freeRolls: 9, stamps: 1 })
  const older = await anonymousUser()
  await pulledOn(older, set, 2)
  await signIn(older, account.sub)
  assert.deepEqual(pick(await me(account)), { freeRolls: 4, stamps: 2 })
})
const pick = ({ freeRolls, stamps }: { freeRolls: number; stamps: number }) => ({ freeRolls, stamps })

test('引き継いだブロックで、口座の募集のうち相手の品を含む物が消え、友だちが解ける', async () => {
  const creator = await registeredUser()
  const theirs = await placeSet({ creator })
  const safe = await newSet()
  const account = await registeredUser()
  const anonymous = await anonymousUser()
  await call(anonymous, 'block_creator', { machine_id: theirs.id })
  const offer = async (give: string, want: string) => {
    const id = randomUUID()
    const capsule = await giveItem(account, give)
    await sql('INSERT INTO trades (id, capsule_id, want_item_id, offered_by) VALUES (?, ?, ?, ?)', id, capsule, want, account.id)
    return id
  }
  const removed = await offer(safe.items[0].id, theirs.items[0].id)
  const kept = await offer(safe.items[1].id, safe.items[2].id)
  for (const pair of [[account.id, creator.id], [creator.id, account.id]])
    await sql('INSERT INTO friendships (user_id, friend_id) VALUES (?, ?)', ...pair)

  await signIn(anonymous, account.sub)
  assert.deepEqual(await sql('SELECT id FROM trades WHERE id IN (?, ?)', removed, kept), [{ id: kept }])
  assert.deepEqual(await sql('SELECT * FROM friendships WHERE user_id = ? OR friend_id = ?', account.id, account.id), [])
  assert.deepEqual(await sql('SELECT creator_id FROM blocks WHERE user_id = ?', account.id), [{ creator_id: creator.id }])
})

test('本登録の利用者は、同じ Apple の口座なら何も変わらず、別の口座には移れない。ほかの利用者は動かない', async () => {
  const set = await newSet()
  const account = await registeredUser()
  const other = await registeredUser()
  await roll(account, set)
  await roll(other, set)
  assert.deepEqual(await signIn(account, account.sub), { user: { id: account.id, token: account.token }, leftBehind: 0 })

  for (const sub of [other.sub, randomUUID()]) {
    assert.deepEqual(await requestSignIn(account, sub), { status: 400, data: { error: 'invalid_request' } })
  }
  assert.equal((await userRow(account.id)).apple_sub, account.sub)
  assert.equal((await pulled(account)).length, 1)
  assert.equal((await pulled(other)).length, 1)
})

test('返事を捨ててやり直しても、同じ利用者になり、品が二重にならない', async () => {
  const set = await newSet()
  // 初めてのサインイン。トークンは変わらないので、同じトークンでやり直す
  const first = await anonymousUser()
  const sub = randomUUID()
  await roll(first, set)
  await requestSignIn(first, sub)
  assert.equal((await signIn(first, sub)).user.id, first.id)
  assert.equal((await pulled(first)).length, 1)

  // 引き継ぎ。新しいトークンを受け取れないと、匿名のトークンは session_lost になり、新しい匿名でやり直す
  const anonymous = await anonymousUser()
  await pulledOn(anonymous, set, 1)
  await requestSignIn(anonymous, sub)
  assert.deepEqual(await post('/auth/nonce', { token: anonymous.token }), { status: 401, data: { error: 'session_lost' } })
  const again = await signIn(await anonymousUser(), sub)
  assert.deepEqual([again.user.id, again.leftBehind], [first.id, 0])
  assert.equal((await pulled(first)).length, 2)
  assert.equal((await usersWith(sub)).length, 1)
})

test('引き継ぎが Apple を待つ間に匿名が回した品も、同じ決まりで移る', async () => {
  const set = await newSet()
  const account = await registeredUser()
  const anonymous = await anonymousUser()
  const token = identityToken({ sub: account.sub, nonce: await nonceFor(anonymous) })
  const keys = await holdKeys()
  const signing = apple(anonymous, token)
  await keys.arrived
  const capsule = await roll(anonymous, set)
  keys.release()
  assert.equal((await signing).data.leftBehind, 0)
  assert.deepEqual(await pulled(account), [capsule.id])
})

test('別々の匿名2人が同時に引き継いでも、同じ日の品は1人の分だけ移る', async () => {
  const set = await newSet()
  // 回していない口座へは片方の全部。まだ口座が無ければ、先の1人が本登録になり、後の1人はそこへ引き継ぐ
  for (const existing of [true, false]) {
    const sub = randomUUID()
    if (existing) await signIn(await anonymousUser(), sub)
    const anonymous = [await anonymousUser(), await anonymousUser()]
    const tokens: string[] = []
    for (const user of anonymous) {
      for (let n = 0; n < 3; n++) await roll(user, set)
      tokens.push(identityToken({ sub, nonce: await nonceFor(user) }))
    }
    const keys = await holdKeys()
    const signing = anonymous.map((user, i) => apple(user, tokens[i]))
    await keys.arrived
    await arrive()
    keys.release()
    const replies = await Promise.all(signing)
    assert.deepEqual(replies.map(({ status }) => status), [200, 200])
    assert.deepEqual(replies.map(({ data }) => data.leftBehind).sort(), [0, 3])
    const accounts = await usersWith(sub)
    assert.equal(accounts.length, 1)
    assert.equal((await pulled({ id: accounts[0].id, token: '' })).length, 3)
    for (const { data } of replies) assert.equal(await ownerOf(data.token), accounts[0].id)
  }
})

test('引き継ぎが Apple を待つ間に匿名が退会したら、何も作らない。口座が退会したら、消えた利用者は戻らない', async () => {
  const set = await newSet()
  {
    const anonymous = await anonymousUser()
    const sub = randomUUID()
    const token = identityToken({ sub, nonce: await nonceFor(anonymous) })
    const keys = await holdKeys()
    const signing = apple(anonymous, token)
    await keys.arrived
    assert.equal((await deleteAccount(anonymous)).status, 200)
    keys.release()
    assert.deepEqual(await signing, { status: 401, data: { error: 'session_lost' } })
    assert.deepEqual(await usersWith(sub), [])
  }
  const account = await registeredUser()
  await roll(account, set)
  const anonymous = await anonymousUser()
  const token = identityToken({ sub: account.sub, nonce: await nonceFor(anonymous) })
  const keys = await holdKeys()
  const signing = apple(anonymous, token)
  await keys.arrived
  assert.equal((await deleteAccount(account, `${account.sub}#code`)).status, 200)
  keys.release()
  // 後から届いた確認は、今の匿名の本登録になる。消えた利用者の物は付かない
  assert.equal((await signing).status, 200)
  assert.deepEqual(await usersWith(account.sub), [{ id: anonymous.id }])
  assert.equal(await userRow(account.id), undefined)
  assert.deepEqual(await call(anonymous, 'list_capsules'), [])
})

// --- 退会

const revoked = async (): Promise<string[]> => (await fetch(new URL('/auth/revoked', store.url))).json()
const count = async (from: string, ...values: string[]) =>
  (await sql<{ count: number }>(`SELECT count(*) AS count FROM ${from}`, ...values))[0].count

test('退会で、渡した品と記録は残り、並んだ機械は下がり、ほかのセットと募集と本人の情報は消える', async () => {
  const leaver = await registeredUser()
  const friend = await registeredUser()
  const listed = await placeSet({ creator: leaver })
  const rolled = await placeSet({ creator: leaver, status: 'returned' })
  const unlisted = await Promise.all(
    ['draft', 'pending', 'returned'].map((status) => placeSet({ creator: leaver, status })),
  )
  const theirs = await placeSet({ creator: friend })
  // 相手が持つ、下がる機械の品。戻された機械でも、回されていれば残す
  const held = [await giveItem(friend, listed.items[0].id), await giveItem(friend, rolled.items[0].id)]
  const mine = await giveItem(leaver, theirs.items[0].id)
  const pulledByLeaver = await pulledOn(leaver, theirs, 1)

  const trade = async (capsule: string, want: string, offered: string, accepted: string | null = null) => {
    const id = randomUUID()
    await sql(
      'INSERT INTO trades (id, capsule_id, want_item_id, offered_by, accepted_by, completed_at) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      capsule,
      want,
      offered,
      accepted,
      accepted && new Date().toISOString(),
    )
    return id
  }
  const ownOpen = await trade(mine, theirs.items[1].id, leaver.id)
  const offeredDone = await trade(held[0], theirs.items[1].id, leaver.id, friend.id)
  const acceptedDone = await trade(pulledByLeaver, listed.items[0].id, friend.id, leaver.id)
  const forUnlisted = await trade(await giveItem(friend, theirs.items[2].id), unlisted[0].items[0].id, friend.id)
  const open = await trade(await giveItem(friend, theirs.items[3].id), listed.items[1].id, friend.id)

  // このうち残るのは、成立した2件と、下がった機械の品を欲しがる他人の募集
  const all: string[] = [ownOpen, offeredDone, acceptedDone, forUnlisted, open]

  const purchase = randomUUID()
  await sql('INSERT INTO purchases (id, user_id, coins, paid_at) VALUES (?, ?, 1, ?)', purchase, leaver.id, new Date().toISOString())
  await sql("INSERT INTO payouts (id, user_id, yen, email) VALUES ('p', ?, 3000, 'leaver@example.com')", leaver.id)
  await sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 1, '試験')", leaver.id)
  await sql('INSERT INTO reports (set_id, user_id) VALUES (?, ?)', theirs.id, leaver.id)
  await sql('INSERT INTO wants (user_id, item_id) VALUES (?, ?)', leaver.id, theirs.items[0].id)
  await sql('INSERT INTO wants (user_id, item_id) VALUES (?, ?)', friend.id, unlisted[0].items[0].id)
  await sql("INSERT INTO profiles (user_id, word1, word2, number, public_id, code) VALUES (?, 1, 2, 30, 'pub', 'CODE')", leaver.id)
  for (const [from, to] of [[leaver, friend], [friend, leaver]]) {
    await sql('INSERT INTO friendships (user_id, friend_id) VALUES (?, ?)', from.id, to.id)
  }
  // ブロックは友だちを解くので、別の相手と両向きに作る
  const stranger = await registeredUser()
  for (const [from, to] of [[leaver, stranger], [stranger, leaver]]) {
    await sql('INSERT INTO blocks (user_id, creator_id) VALUES (?, ?)', from.id, to.id)
  }
  // 別の端末のトークン
  const second = (await signIn(await anonymousUser(), leaver.sub)).user

  const code = `${leaver.sub}#${randomUUID()}`
  secrets.push(code, `refresh:${code}`, second.token, 'leaver@example.com')
  assert.deepEqual(await deleteAccount(leaver, code), { status: 200, data: {} })
  assert.ok((await revoked()).includes(`refresh:${code}`))

  assert.equal(await userRow(leaver.id), undefined)
  for (const { token } of [leaver, second]) assert.equal(await ownerOf(token), undefined)
  for (const table of ['reports', 'wants', 'profiles']) assert.equal(await count(`${table} WHERE user_id = ?`, leaver.id), 0, table)
  assert.equal(await count('friendships WHERE ? IN (user_id, friend_id)', leaver.id), 0)
  assert.equal(await count('blocks WHERE ? IN (user_id, creator_id)', leaver.id), 0)
  assert.equal(await count('wants WHERE user_id = ?', friend.id), 0)

  assert.deepEqual(
    await sql('SELECT id, status, creator_id FROM sets WHERE creator_id = ? ORDER BY id', leaver.id),
    [listed.id, rolled.id].sort().map((id) => ({ id, status: 'closed', creator_id: leaver.id })),
  )
  // 渡した品は残り、本人の持ち物は持ち主が空になる。回した人の番号は残る
  assert.equal(await count('capsules WHERE owner_id = ? AND id IN (?, ?)', friend.id, ...held), 2)
  assert.deepEqual(await sql('SELECT owner_id, pulled_by FROM capsules WHERE id = ?', pulledByLeaver), [
    { owner_id: null, pulled_by: leaver.id },
  ])
  assert.deepEqual(await sql('SELECT owner_id FROM capsules WHERE id = ?', mine), [{ owner_id: null }])
  assert.deepEqual(
    (await sql<{ id: string }>('SELECT id FROM trades')).map((t) => t.id).filter((id) => all.includes(id)).sort(),
    [offeredDone, acceptedDone, open].sort(),
  )
  assert.deepEqual(await sql('SELECT offered_by, accepted_by FROM trades WHERE id = ?', offeredDone), [
    { offered_by: null, accepted_by: friend.id },
  ])
  assert.deepEqual(await sql('SELECT offered_by, accepted_by FROM trades WHERE id = ?', acceptedDone), [
    { offered_by: friend.id, accepted_by: null },
  ])

  assert.equal(await count('purchases WHERE id = ? AND user_id = ?', purchase, leaver.id), 1)
  assert.equal(await count("payouts WHERE id = 'p' AND user_id = ?", leaver.id), 1)
  assert.equal(await count('grants WHERE user_id = ?', leaver.id), 1)
})

test('匿名の利用者は、認可コードなしで退会できる', async () => {
  const user = await anonymousUser()
  const capsule = await roll(user, await newSet())
  const before = (await revoked()).length
  assert.deepEqual(await deleteAccount(user), { status: 200, data: {} })
  assert.equal(await userRow(user.id), undefined)
  assert.equal((await revoked()).length, before)
  assert.deepEqual(await sql('SELECT owner_id, pulled_by FROM capsules WHERE id = ?', capsule.id), [
    { owner_id: null, pulled_by: user.id },
  ])
})

test('Apple の交換か取り消しが失敗すると、何も消えない。別の Apple の口座の認可コードでは取り消さない', async () => {
  const user = await registeredUser()
  await placeSet({ creator: user, status: 'draft' })
  await giveCoins(user, 1)
  const before = await snapshot()

  assert.deepEqual(await deleteAccount(user), { status: 400, data: { error: 'authorization_required' } })
  assert.deepEqual(await deleteAccount(user, ''), { status: 400, data: { error: 'authorization_required' } })
  const other = `${randomUUID()}#code`
  for (const code of [`${user.sub}#[交換失敗]`, `${user.sub}#[取消失敗]`, other]) {
    secrets.push(code)
    assert.equal((await deleteAccount(user, code)).status, 500, code)
  }
  assert.ok(!(await revoked()).includes(`refresh:${other}`))
  assert.deepEqual(await snapshot(), before)
})

test('Apple につながらないか、秘密の値が足りなければ、何も消えない', async (t) => {
  const { APPLE_PRIVATE_KEY, ...incomplete } = store.vars
  for (const vars of [{ ...store.vars, APPLE_ID_URL: 'http://127.0.0.1:1' }, incomplete]) {
    const other = await otherServer(t, vars)
    await other.sql("UPDATE users SET apple_sub = 'subject'")
    const before = await snapshot(other.sql)
    const reply = await post('/account/delete', { token: other.user.token, body: { authorizationCode: 'subject#c' }, url: other.url })
    assert.equal(reply.status, 500)
    assert.deepEqual(await snapshot(other.sql), before)
    assert.ok(!other.logs().join('\n').includes(other.user.token))
  }
})

test('Apple を待つ間に別の端末がサインインしても、2回退会しても、何も残らない', async () => {
  const set = await newSet()
  for (const route of ['POST /auth/token', 'POST /auth/revoke'] as const) {
    const account = await registeredUser()
    await roll(account, set)
    const apple = hold(route)
    const leaving = deleteAccount(account, `${account.sub}#a`)
    await apple.arrived
    const second = (await signIn(await anonymousUser(), account.sub)).user
    await roll(second, set)
    const again = deleteAccount(second, `${account.sub}#b`)
    await arrive()
    apple.release()
    const replies = await Promise.all([leaving, again])
    // 後に終わる方は、利用者がもう無い
    assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 401])
    assert.equal(await userRow(account.id), undefined)
    assert.deepEqual(await usersWith(account.sub), [])
    for (const { token } of [account, second]) assert.equal(await ownerOf(token), undefined)
    assert.equal(await count('capsules WHERE owner_id = ?', account.id), 0)
  }
})
