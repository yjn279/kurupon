import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  INTERMEDIATE_MARK,
  KeyUsageFlags,
  LEAF_MARK,
  issue,
  notificationPayload,
  signJws,
  testChain,
  testPki,
  transactionPayload,
  type CertificateOptions,
  type Chain,
} from '../scripts/store.ts'
import {
  admin,
  apiUrl,
  anonymousUser,
  call,
  giveCoins,
  newClient,
  placeSet,
  race,
  registeredUser,
  rejects,
  type User,
} from './helpers.ts'

const functionsUrl = `${apiUrl}/functions/v1`

const coin1 = 'com.yjn279.kurupon.coin1'
const coin10 = 'com.yjn279.kurupon.coin10'

const start = (user: User, coins = 1) => call<string>(user, 'start_purchase', { coins })
const coins = async (user: User) => (await call(user, 'my_state')).coins as number
const yenLeft = async (user: User) => (await call(user, 'my_state')).coinYenLeft as number

const transaction = (purchaseId: string, fields: Record<string, unknown> = {}, chain: Chain = testChain()) =>
  signJws(transactionPayload({ productId: coin1, appAccountToken: purchaseId, ...fields }), chain)

async function result(response: Response) {
  return { status: response.status, body: await response.json() }
}
const ok = { status: 200, body: {} }
const invalid = { status: 400, body: { error: 'purchase_invalid' } }

async function confirm(user: User, jws: unknown) {
  const { data, error } = await user.client.functions.invoke('confirm-purchase', { body: { transaction: jws } })
  return error ? result(error.context) : { status: 200, body: data }
}

// Apple はログイン情報を付けずに送ってくる
const notify = async (signedPayload: unknown) =>
  result(
    await fetch(`${functionsUrl}/apple-notifications`, { method: 'POST', body: JSON.stringify({ signedPayload }) }),
  )

const notification = (type: string, jws: string, data?: Record<string, unknown>, chain?: Chain) =>
  signJws(notificationPayload(type, jws, data), chain)

async function row(id: string) {
  const { data, error } = await admin.from('purchases').select('*').eq('id', id).single()
  assert.ifError(error)
  return data!
}

async function insertPurchases(user: User, rows: Record<string, unknown>[]) {
  const { error } = await admin.from('purchases').insert(rows.map((r) => ({ user_id: user.id, ...r })))
  assert.ifError(error)
}

/** 9,000円分を支払い済みにする */
const spend9000 = (user: User) =>
  insertPurchases(user, Array.from({ length: 9 }, () => ({ coins: 10, paid_at: new Date().toISOString() })))

// --- G11 偽の取引は通らない ---

/** 偽物が拒まれて残高が変わらず、同じ購入が本物なら通る（拒んだ理由が購入の行ではない）ことを確かめる */
function forgery(name: string, forge: (purchaseId: string) => string | Promise<string>) {
  test(`G11 ${name}`, async () => {
    const user = await registeredUser()
    const id = await start(user)
    assert.deepEqual(await confirm(user, await forge(id)), invalid)
    assert.equal(await coins(user), 0)
    assert.equal((await row(id)).paid_at, null)
    assert.deepEqual(await confirm(user, transaction(id)), ok)
    assert.equal(await coins(user), 1)
  })
}

async function otherChain(): Promise<Chain> {
  const root = await issue('Root')
  const intermediate = await issue('Intermediate', { issuer: root, mark: INTERMEDIATE_MARK })
  return [await issue('Leaf', { issuer: intermediate, ca: false, mark: LEAF_MARK }), intermediate, root]
}

/** 信頼するルートから、葉か中間の作り方だけを変えた連なり */
async function chainWith(change: { leaf?: CertificateOptions; intermediate?: CertificateOptions }, root = testPki().root) {
  const intermediate = await issue('Intermediate', { issuer: root, mark: INTERMEDIATE_MARK, ...change.intermediate })
  const leaf = await issue('Leaf', { issuer: intermediate, ca: false, mark: LEAF_MARK, ...change.leaf })
  return [leaf, intermediate, root] satisfies Chain
}

const past = { notBefore: new Date(Date.now() - 2 * 86400_000), notAfter: new Date(Date.now() - 60_000) }
const future = { notBefore: new Date(Date.now() + 3600_000) }

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())

forgery('別のルートの連なり', async (id) => transaction(id, {}, await otherChain()))

forgery('別のルートの連なりに、信頼するルートを添えた物', async (id) => {
  const [leaf, intermediate] = await otherChain()
  return transaction(id, {}, [leaf, intermediate, testPki().root])
})

forgery('別の中間が出した葉に、本物の中間を添えた物', async (id) => {
  const [leaf] = await otherChain()
  const [, intermediate, root] = testChain()
  return transaction(id, {}, [leaf, intermediate, root])
})

forgery('ルートを省いた連なり', (id) => transaction(id, {}, testChain().slice(0, 2) as unknown as Chain))

forgery('別の鍵の署名', async (id) => {
  const other = await issue('Leaf', { ca: false })
  return signJws(transactionPayload({ productId: coin1, appAccountToken: id }), testChain(), other.key)
})

forgery('alg が none で署名の無い物', (id) => {
  const [header, payload] = transaction(id).split('.')
  return `${encode({ ...decode(header), alg: 'none' })}.${payload}.`
})

forgery('alg を HS256 にして証明書を鍵に署名した物', (id) => {
  const [header, payload] = transaction(id).split('.')
  const input = `${encode({ ...decode(header), alg: 'HS256' })}.${payload}`
  const signature = createHmac('sha256', Buffer.from(testChain()[0].cert, 'base64')).update(input)
  return `${input}.${signature.digest('base64url')}`
})

forgery('中身の改ざん', (id) => {
  const [header, payload, signature] = transaction(id, { environment: 'Sandbox' }).split('.')
  return `${header}.${encode({ ...decode(payload), environment: 'Production' })}.${signature}`
})

forgery('期限切れの葉', async (id) => transaction(id, {}, await chainWith({ leaf: past })))
forgery('期限切れの中間', async (id) => transaction(id, {}, await chainWith({ intermediate: past })))
forgery('期限切れのルート', async (id) => transaction(id, {}, await chainWith({}, testPki().expiredRoot)))
forgery('まだ有効でない葉', async (id) => transaction(id, {}, await chainWith({ leaf: future })))

forgery('印のない葉', async (id) => transaction(id, {}, await chainWith({ leaf: { mark: undefined } })))
forgery('印のない中間', async (id) => transaction(id, {}, await chainWith({ intermediate: { mark: undefined } })))

forgery('署名に使えない用途の葉', async (id) =>
  transaction(id, {}, await chainWith({ leaf: { usages: KeyUsageFlags.keyAgreement } })),
)
forgery('認証局の印が付いた葉', async (id) => transaction(id, {}, await chainWith({ leaf: { basicCa: true } })))
forgery('認証局でない中間', async (id) =>
  transaction(id, {}, await chainWith({ intermediate: { basicCa: false } })),
)
forgery('証明書を出せない用途の中間', async (id) =>
  transaction(id, {}, await chainWith({ intermediate: { usages: KeyUsageFlags.digitalSignature } })),
)

forgery('別の bundleId', (id) => transaction(id, { bundleId: 'app.other' }))
forgery('Xcode の取引', (id) => transaction(id, { environment: 'Xcode' }))
forgery('枚数と品番の不一致', (id) => transaction(id, { productId: coin10 }))
forgery('知らない品番', (id) => transaction(id, { productId: 'com.yjn279.kurupon.coin100' }))
forgery('数量が2', (id) => transaction(id, { quantity: 2 }))
forgery('存在しない購入の番号', () => transaction(randomUUID()))
forgery('購入の番号でない値', () => transaction('1'))

test('G11 本文や取引が無い呼び出し', async () => {
  const user = await registeredUser()
  assert.deepEqual(await confirm(user, undefined), invalid)
  assert.deepEqual(await confirm(user, 'abc'), invalid)
  assert.equal(await coins(user), 0)
})

// --- G12 同じ取引は1度だけ ---

test('G12 同じ取引を同時に10回送っても、増えるのは1回分', async () => {
  const user = await registeredUser()
  const id = await start(user, 10)
  const jws = transaction(id, { productId: coin10 })
  const results = await Promise.all(Array.from({ length: 10 }, () => confirm(user, jws)))
  assert.deepEqual(results, Array(10).fill(ok))
  assert.equal(await coins(user), 10)

  assert.deepEqual(await confirm(user, transaction(id, { productId: coin10 })), invalid)
  assert.equal(await coins(user), 10)
})

test('G12 1つの購入に別々の取引を同時に送ると、通るのは1つ', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const results = await Promise.all(Array.from({ length: 10 }, () => confirm(user, transaction(id))))
  assert.equal(results.filter((r) => r.status === 200).length, 1)
  assert.equal(results.filter((r) => r.status === 400).length, 9)
  assert.equal(await coins(user), 1)
})

test('Production と Sandbox の取引を受け付けて記録する', async () => {
  const user = await registeredUser()
  for (const environment of ['Production', 'Sandbox']) {
    const id = await start(user)
    assert.deepEqual(await confirm(user, transaction(id, { environment })), ok)
    assert.equal((await row(id)).sandbox, environment === 'Sandbox')
  }
  assert.equal(await coins(user), 2)
})

// --- G13 月10,000円まで ---

test('G13 上限ちょうどまで始められる', async () => {
  const user = await registeredUser()
  await spend9000(user)
  await start(user, 10)
  assert.equal(await yenLeft(user), 0)
  await rejects(user, 'start_purchase', { coins: 1 }, 'monthly_limit')
})

test('G13 残り1,000円で10枚を同時に5回始めると、成功は1。取り消すと枠が戻る', async () => {
  const user = await registeredUser()
  await spend9000(user)
  const { succeeded, errors } = await race(user, Array(5).fill(['start_purchase', { coins: 10 }]))
  assert.equal(succeeded, 1)
  assert.deepEqual(errors, Array(4).fill('monthly_limit'))

  const { data, error } = await admin.from('purchases').select('id').eq('user_id', user.id).is('paid_at', null)
  assert.ifError(error)
  const id = data![0].id

  await call(await registeredUser(), 'cancel_purchase', { id })
  assert.equal(await yenLeft(user), 0, '他人の購入は消せない')
  await call(user, 'cancel_purchase', { id })
  assert.equal(await yenLeft(user), 1000)
})

test('G13 支払い済みの購入は取り消せない', async () => {
  const user = await registeredUser()
  const id = await start(user)
  assert.deepEqual(await confirm(user, transaction(id)), ok)
  await call(user, 'cancel_purchase', { id })
  assert.equal(await coins(user), 1)
})

test('G13 未払いは24時間で枠が戻り、後から支払われれば上限を超えても残高に入る', async () => {
  const user = await registeredUser()
  const id = await start(user, 10)
  const old = new Date(Date.now() - 25 * 3600_000).toISOString()
  assert.ifError((await admin.from('purchases').update({ created_at: old }).eq('id', id)).error)
  assert.equal(await yenLeft(user), 10000)

  await spend9000(user)
  await start(user, 10)
  assert.deepEqual(await confirm(user, transaction(id, { productId: coin10 })), ok)
  assert.equal(await coins(user), 100)
})

test('G13 月は日本時間で変わる', async () => {
  const jst = new Date(Date.now() + 9 * 3600_000)
  const monthStart = Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), 1) - 9 * 3600_000
  const user = await registeredUser()
  const paid = (at: number) => ({ coins: 10, created_at: new Date(at).toISOString(), paid_at: new Date(at).toISOString() })
  await insertPurchases(user, [paid(monthStart - 1000)])
  assert.equal(await yenLeft(user), 10000)
  await insertPurchases(user, [paid(monthStart)])
  assert.equal(await yenLeft(user), 9000)
  // 先月に始めて今月支払った物は、今月に数える
  await insertPurchases(user, [{ ...paid(monthStart), created_at: new Date(monthStart - 1000).toISOString() }])
  assert.equal(await yenLeft(user), 8000)
})

test('購入を始めるのと取り消すのは本登録の人だけ', async () => {
  const user = await anonymousUser()
  await rejects(user, 'start_purchase', { coins: 1 }, 'sign_in_required')
  await rejects(user, 'cancel_purchase', { id: randomUUID() }, 'sign_in_required')
})

test('サーバーだけの関数はアプリから呼べない', async () => {
  const user = await registeredUser()
  const args = { purchase_id: await start(user), coins: 1, transaction_id: 'x', sandbox: false }
  for (const client of [newClient(), user.client]) {
    assert.equal((await client.rpc('confirm_purchase', args)).error?.code, '42501')
    assert.equal((await client.rpc('refund_purchase', { ...args, refunded: false, signed_at: new Date().toISOString() })).error?.code, '42501')
  }
  assert.equal(await coins(user), 0)
})

// --- G14 返金は1度だけ引く ---

async function bought(count = 1) {
  const user = await registeredUser()
  const id = await start(user, count)
  const jws = transaction(id, { productId: count === 1 ? coin1 : coin10 })
  assert.deepEqual(await confirm(user, jws), ok)
  return { user, id, jws }
}

test('G14 同じ返金通知を同時に5回送っても、引くのは1回分。取り消されると戻る', async () => {
  const { user, jws } = await bought(10)
  await giveCoins(user, 3)
  const refund = notification('REFUND', jws)
  assert.deepEqual(await Promise.all(Array.from({ length: 5 }, () => notify(refund))), Array(5).fill(ok))
  assert.equal(await coins(user), 3)
  assert.equal(await yenLeft(user), 10000 - 1300, '枠は戻らない')

  assert.deepEqual(await notify(notification('REFUND_REVERSED', jws)), ok)
  assert.equal(await coins(user), 13)
})

test('G14 取り消しの後に届いた古い返金通知では引かない', async () => {
  const { user, jws } = await bought()
  const refund = notification('REFUND', jws)
  assert.deepEqual(await notify(refund), ok)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(await notify(notification('REFUND_REVERSED', jws)), ok)
  assert.deepEqual(await notify(refund), ok)
  assert.equal(await coins(user), 1)
})

test('G14 返金済みの印がある取引は、残高に入れずに受け付ける', async () => {
  const user = await registeredUser()
  const id = await start(user)
  assert.deepEqual(await confirm(user, transaction(id, { revocationDate: Date.now() })), ok)
  assert.equal(await coins(user), 0)
  assert.ok((await row(id)).refunded_at)
})

test('G14 返金が取り消された後は、古い取引が送り直されても引かない', async () => {
  const { user, id, jws } = await bought()
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(await notify(notification('REFUND_REVERSED', jws)), ok)
  const stale = transaction(id, { transactionId: (await row(id)).transaction_id, revocationDate: Date.now() })
  assert.deepEqual(await confirm(user, stale), ok)
  assert.equal(await coins(user), 1)
})

test('G14 使った後の返金はマイナスになり、品と収益は変わらない', async () => {
  const creator = await registeredUser()
  const machine = await placeSet({ creator })
  const { user, jws } = await bought()
  await call(user, 'roll', { machine_id: machine.id, pay: 'coin' })

  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  assert.equal(await coins(user), -1)
  assert.equal((await call<unknown[]>(user, 'list_capsules')).length, 1)
  assert.equal((await call(creator, 'my_state')).earnedYen, 40)
})

test('G14 支払いの確認より先に返金が届いても、コインは増えない', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const jws = transaction(id)
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  assert.equal(await coins(user), 0)
  assert.deepEqual(await confirm(user, jws), ok)
  assert.equal(await coins(user), 0)
  await call(user, 'cancel_purchase', { id })
  assert.equal(await yenLeft(user), 9900)
})

test('検証できない通知は 400 で、残高は変わらない', async () => {
  const { user, id, jws } = await bought()
  const foreign = await otherChain()
  const forged = [
    notification('REFUND', jws, {}, foreign),
    notification('REFUND', transaction(id, {}, foreign)),
    notification('REFUND', jws, { bundleId: 'app.other' }),
    notification('REFUND', jws, { environment: 'Xcode' }),
    notification('REFUND', transaction(id, { bundleId: 'app.other' })),
    // 支払いに使った物と別の取引
    notification('REFUND', transaction(id)),
    'abc',
    undefined,
  ]
  for (const payload of forged) assert.deepEqual(await notify(payload), invalid)
  assert.equal(await coins(user), 1)
})

test('扱わない種類の通知は 200 で、残高は変わらない', async () => {
  const { user, jws } = await bought()
  for (const type of ['TEST', 'CONSUMPTION_REQUEST', 'REFUND_DECLINED']) {
    assert.deepEqual(await notify(notification(type, jws)), ok)
  }
  assert.equal(await coins(user), 1)
})
