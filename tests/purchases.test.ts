import assert from 'node:assert/strict'
import { createHmac, randomUUID, X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  INTERMEDIATE_MARK,
  KeyUsageFlags,
  LEAF_MARK,
  hold,
  issue,
  notificationPayload,
  signJws,
  testChain,
  testPki,
  transactionPayload,
  type CertificateOptions,
  type Chain,
} from '../scripts/store.ts'
import { startServer } from '../scripts/workerd.ts'
import {
  anonymousUser,
  call,
  deleteAccount,
  earn,
  giveCoins,
  placeSet,
  post,
  race,
  registeredUser,
  rejects,
  server,
  sql,
  store,
  type PlacedSet,
  type User,
} from './helpers.ts'

const coin1 = 'com.yjn279.kurupon.coin1'
const coin10 = 'com.yjn279.kurupon.coin10'

const start = (user: User, coins = 1) => call<string>(user, 'start_purchase', { coins })
const coins = async (user: User) => (await call(user, 'my_state')).coins as number
const yenLeft = async (user: User) => (await call(user, 'my_state')).coinYenLeft as number

const transaction = (purchaseId: string, fields: Record<string, unknown> = {}, chain: Chain = testChain()) =>
  signJws(transactionPayload({ productId: coin1, appAccountToken: purchaseId, ...fields }), chain)

const ok = { status: 200, data: {} }
const invalid = { status: 400, data: { error: 'purchase_invalid' } }

// ログインは付けない。Apple も付けずに通知を送ってくる
const confirm = (jws: unknown, url?: URL) => post('/purchases/confirm', { body: { transaction: jws }, url })
const notify = (signedPayload: unknown, url?: URL) => post('/apple/notifications', { body: { signedPayload }, url })

const notification = (type: string, jws: string, data?: Record<string, unknown>, chain?: Chain) =>
  signJws(notificationPayload(type, jws, data), chain)

async function row(id: string) {
  const [found] = await sql<Record<string, any>>('SELECT * FROM purchases WHERE id = ?', id)
  assert.ok(found)
  return found
}

async function insertPurchases(user: User, rows: { coins: number; paid_at: string; created_at?: string }[]) {
  for (const { coins, paid_at, created_at = new Date().toISOString() } of rows)
    await sql(
      'INSERT INTO purchases (id, user_id, coins, created_at, paid_at) VALUES (?, ?, ?, ?, ?)',
      randomUUID(),
      user.id,
      coins,
      created_at,
      paid_at,
    )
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
    assert.deepEqual(await confirm(await forge(id)), invalid)
    assert.equal(await coins(user), 0)
    assert.equal((await row(id)).paid_at, null)
    assert.deepEqual(await confirm(transaction(id)), ok)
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

forgery('証明書が4枚', (id) => transaction(id, {}, [...testChain(), testPki().root] as unknown as Chain))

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

forgery('発行者の名前が中間と違う葉', async (id) => {
  const [, intermediate, root] = testChain()
  const leaf = await issue('Leaf', { issuer: { cert: root.cert, key: intermediate.key }, ca: false, mark: LEAF_MARK })
  return transaction(id, {}, [leaf, intermediate, root])
})

forgery('別の bundleId', (id) => transaction(id, { bundleId: 'app.other' }))
forgery('Xcode の取引', (id) => transaction(id, { environment: 'Xcode' }))
forgery('枚数と品番の不一致', (id) => transaction(id, { productId: coin10 }))
forgery('知らない品番', (id) => transaction(id, { productId: 'com.yjn279.kurupon.coin100' }))
forgery('数量が2', (id) => transaction(id, { quantity: 2 }))
forgery('存在しない購入の番号', () => transaction(randomUUID()))
forgery('購入の番号でない値', () => transaction('1'))
forgery('取引の番号が無い', (id) => transaction(id, { transactionId: undefined }))
forgery('取引の番号が空', (id) => transaction(id, { transactionId: '' }))

test('G11 本文や取引が無い呼び出し', async () => {
  const user = await registeredUser()
  assert.deepEqual(await confirm(undefined), invalid)
  assert.deepEqual(await confirm('abc'), invalid)
  // 本文が JSON でない、本文がオブジェクトでない
  for (const path of ['/purchases/confirm', '/apple/notifications'])
    for (const body of ['', '{', 'null', '1']) {
      const response = await fetch(new URL(path, server.url), { method: 'POST', body })
      assert.deepEqual({ status: response.status, data: await response.json() }, invalid)
    }
  assert.equal(await coins(user), 0)
})

// --- G12 同じ取引は1度だけ ---

test('G12 同じ取引を同時に10回送っても、増えるのは1回分', async () => {
  const user = await registeredUser()
  const id = await start(user, 10)
  const jws = transaction(id, { productId: coin10 })
  const results = await Promise.all(Array.from({ length: 10 }, () => confirm(jws)))
  assert.deepEqual(results, Array(10).fill(ok))
  assert.equal(await coins(user), 10)

  assert.deepEqual(await confirm(transaction(id, { productId: coin10 })), invalid)
  assert.equal(await coins(user), 10)
})

test('G12 1つの購入に別々の取引を同時に送ると、通るのは1つ', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const results = await Promise.all(Array.from({ length: 10 }, () => confirm(transaction(id))))
  assert.equal(results.filter((r) => r.status === 200).length, 1)
  assert.equal(results.filter((r) => r.status === 400).length, 9)
  assert.equal(await coins(user), 1)
})

test('Production と Sandbox の取引を受け付けて記録する', async () => {
  const user = await registeredUser()
  for (const environment of ['Production', 'Sandbox']) {
    const id = await start(user)
    assert.deepEqual(await confirm(transaction(id, { environment })), ok)
    assert.equal((await row(id)).sandbox, Number(environment === 'Sandbox'))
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

  const [{ id }] = await sql<{ id: string }>('SELECT id FROM purchases WHERE user_id = ? AND paid_at IS NULL', user.id)

  await call(await registeredUser(), 'cancel_purchase', { id })
  assert.equal(await yenLeft(user), 0, '他人の購入は消せない')
  await call(user, 'cancel_purchase', { id })
  assert.equal(await yenLeft(user), 1000)
})

test('G13 支払い済みの購入は取り消せない', async () => {
  const user = await registeredUser()
  const id = await start(user)
  assert.deepEqual(await confirm(transaction(id)), ok)
  await call(user, 'cancel_purchase', { id })
  assert.equal(await coins(user), 1)
})

test('G13 未払いは24時間で枠が戻り、後から支払われれば上限を超えても残高に入る', async () => {
  const user = await registeredUser()
  const id = await start(user, 10)
  const old = new Date(Date.now() - 25 * 3600_000).toISOString()
  await sql('UPDATE purchases SET created_at = ? WHERE id = ?', old, id)
  assert.equal(await yenLeft(user), 10000)

  await spend9000(user)
  await start(user, 10)
  assert.deepEqual(await confirm(transaction(id, { productId: coin10 })), ok)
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

test('G13 前の月の1万円を超えた分は、次の月の枠から順に引く', async () => {
  const jst = new Date(Date.now() + 9 * 3600_000)
  /** count か月前の15日に、100コインの単位で支払う */
  const paid = (user: User, count: number, coins: number) => {
    const at = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - count, 15)).toISOString()
    return insertPurchases(user, Array.from({ length: coins / 10 }, () => ({ coins: 10, created_at: at, paid_at: at })))
  }
  const over = await registeredUser()
  await paid(over, 1, 110)
  assert.equal(await yenLeft(over), 9000)
  await start(over, 10)
  assert.equal(await yenLeft(over), 8000)

  // 2か月前の250コインは、前の月の枠で100枚を引いて、今月に50枚が残る
  const far = await registeredUser()
  await paid(far, 2, 250)
  assert.equal(await yenLeft(far), 5000)
  // 途中の月の支払いも足してから引く
  await paid(far, 1, 80)
  assert.equal(await yenLeft(far), 0)
  await rejects(far, 'start_purchase', { coins: 1 }, 'monthly_limit')
})

test('購入を始めるのと取り消すのは本登録の人だけ', async () => {
  const user = await anonymousUser()
  await rejects(user, 'start_purchase', { coins: 1 }, 'sign_in_required')
  await rejects(user, 'cancel_purchase', { id: randomUUID() }, 'sign_in_required')
})

test('サーバーだけの関数はアプリから呼べない', async () => {
  const user = await registeredUser()
  const args = { purchase_id: await start(user), coins: 1, transaction_id: 'x', sandbox: false }
  for (const [token, status] of [[undefined, 401], [user.token, 404]] as const) {
    assert.equal((await post('/rpc/confirm_purchase', { token, body: args })).status, status)
    assert.equal((await post('/rpc/refund_purchase', { token, body: { ...args, refunded: false } })).status, status)
  }
  assert.equal(await coins(user), 0)
})

// --- G14 返金は1度だけ引く ---

async function bought(count = 1) {
  const user = await registeredUser()
  const id = await start(user, count)
  const jws = transaction(id, { productId: count === 1 ? coin1 : coin10 })
  assert.deepEqual(await confirm(jws), ok)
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
  assert.deepEqual(await confirm(transaction(id, { revocationDate: Date.now() })), ok)
  assert.equal(await coins(user), 0)
  assert.ok((await row(id)).refunded_at)
})

test('G14 返金が取り消された後は、古い取引が送り直されても引かない', async () => {
  const { user, id, jws } = await bought()
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(await notify(notification('REFUND_REVERSED', jws)), ok)
  const stale = transaction(id, { transactionId: (await row(id)).transaction_id, revocationDate: Date.now() })
  assert.deepEqual(await confirm(stale), ok)
  assert.equal(await coins(user), 1)
})

test('G14 使った後の返金は残高がマイナスになり、品は残る', async () => {
  const machine = await placeSet({ creator: await registeredUser() })
  const { user, jws } = await bought()
  await call(user, 'roll', { machine_id: machine.id, pay: 'coin' })

  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  assert.equal(await coins(user), -1)
  assert.equal((await call<unknown[]>(user, 'list_capsules')).length, 1)
})

// --- 返金と作った人の収益 ---

const earned = async (user: User) => (await call(user, 'my_state')).earnedYen as number
const payable = async (user: User) => (await call(user, 'my_state')).payableYen as number

/** 収益の入る機械を持つ、作った人 */
async function maker() {
  const creator = await registeredUser()
  return { creator, set: await placeSet({ creator }) }
}

const rollCoins = async (user: User, set: PlacedSet, count = 1) => {
  for (let i = 0; i < count; i++) await call(user, 'roll', { machine_id: set.id, pay: 'coin' })
}

async function buy(user: User, count = 1) {
  const jws = transaction(await start(user, count), { productId: count === 1 ? coin1 : coin10 })
  assert.deepEqual(await confirm(jws), ok)
  return jws
}

/** 通知は署名の日時の順に反映するので、前の通知と同じ日時にならないようにする */
async function send(type: 'REFUND' | 'REFUND_REVERSED', jws: string) {
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(await notify(notification(type, jws)), ok)
}

test('返金でコインが足りなくなった分だけ収益が減り、返金の取り消しと買い直しで戻る', async () => {
  const { creator, set } = await maker()
  const { user, jws: first } = await bought()
  await rollCoins(user, set)
  const second = await buy(user)

  await send('REFUND', second)
  assert.equal(await earned(creator), 40, '使っていないコインの返金')
  await send('REFUND', first)
  assert.equal(await earned(creator), 0)
  await send('REFUND_REVERSED', first)
  assert.equal(await earned(creator), 40)
  await send('REFUND', first)
  assert.equal(await earned(creator), 0)
  await buy(user)
  assert.equal(await earned(creator), 40)
})

test('機械の費用に使った分は引かず、回した分を新しい順に引く', async () => {
  const a = await maker()
  const b = await maker()
  const { user, jws } = await bought(10)
  await call(user, 'start_set', { name: '作りかけ', color: '#ff6644', capsule_color: '#ff6644', shape: 'box' })
  await rollCoins(user, a.set, 7)
  await send('REFUND', jws)
  assert.deepEqual([await earned(a.creator), await payable(a.creator)], [0, 0])

  const other = await registeredUser()
  await buy(other)
  const unused = await buy(other)
  await rollCoins(other, a.set)
  await rollCoins(other, b.set)
  await send('REFUND', unused)
  assert.deepEqual([await earned(a.creator), await earned(b.creator)], [40, 0])
})

test('残高がマイナスにならない返金では、収益は変わらない', async () => {
  const { creator, set } = await maker()
  const { user } = await bought(10)
  await rollCoins(user, set, 10)
  await sql("INSERT INTO grants (user_id, coins, reason) VALUES (?, 10, '試験')", user.id)
  await rollCoins(user, set, 10)
  const unused = await buy(user, 10)
  await send('REFUND', unused)
  assert.deepEqual([await coins(user), await earned(creator)], [0, 400])
})

test('申請の後の返金で未申請の額は負になり、次の収益から引かれる', async () => {
  const { creator, set } = await maker()
  await earn(set, 74)
  const { user, jws } = await bought()
  await rollCoins(user, set)
  assert.equal(await call(creator, 'request_payout', { email: 'creator@example.com' }), 3000)

  await send('REFUND', jws)
  assert.deepEqual([await earned(creator), await payable(creator)], [2960, -40])
  await earn(set, 75)
  assert.equal(await payable(creator), 2960)
  await rejects(creator, 'request_payout', { email: 'creator@example.com' }, 'payout_too_small')
  await earn(set, 1)
  assert.equal(await call(creator, 'request_payout', { email: 'creator@example.com' }), 3000)
})

test('返金した人が退会しても、返金と退会のどちらが先でも、引く額は同じ', async () => {
  for (const order of ['退会が先', '返金が先']) {
    // 1枚ずつの回し分けと、作りかけの機械がある人。退会で作りかけの機械は消え、購入と回した記録は残る
    const { creator, set } = await maker()
    const buyer = await registeredUser()
    const ten = await buy(buyer, 10)
    await buy(buyer)
    await rollCoins(buyer, set, 11)
    const builder = await registeredUser()
    const all = await buy(builder, 10)
    await call(builder, 'start_set', { name: '作りかけ', color: '#ff6644', capsule_color: '#ff6644', shape: 'box' })
    await rollCoins(builder, set, 7)

    const leave = async () => {
      for (const user of [buyer, builder])
        assert.equal((await deleteAccount(user, `${user.sub}#${randomUUID()}`)).status, 200)
    }
    const refund = async () => {
      await send('REFUND', ten)
      await send('REFUND', all)
    }
    for (const step of order === '退会が先' ? [leave, refund] : [refund, leave]) await step()
    assert.equal(await earned(creator), 40, order)
  }
})

test('G14 支払いの確認より先に返金が届いても、コインは増えない', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const jws = transaction(id)
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  assert.equal(await coins(user), 0)
  assert.deepEqual(await confirm(jws), ok)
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

// --- 番号の形、取引番号、割り込み ---

test('大文字の appAccountToken の取引と返金が、その購入に入る', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const jws = transaction(id.toUpperCase())
  assert.deepEqual(await confirm(jws), ok)
  assert.ok((await row(id)).paid_at)
  assert.equal(await coins(user), 1)
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  assert.equal(await coins(user), 0)
})

test('別の購入で使われた取引番号は、確認も返金の通知も断り、残高は変わらない', async () => {
  const user = await registeredUser()
  const first = await start(user)
  const second = await start(user)
  assert.deepEqual(await confirm(transaction(first, { transactionId: 'same' })), ok)
  const reused = transaction(second, { transactionId: 'same' })
  assert.deepEqual(await confirm(reused), invalid)
  assert.deepEqual(await notify(notification('REFUND', reused)), invalid)
  assert.equal((await row(second)).paid_at, null)
  assert.equal(await coins(user), 1)
})

test('支払いの確認と返金が同時に届いても、コインは増えない', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const jws = transaction(id)
  assert.deepEqual(await Promise.all([confirm(jws), notify(notification('REFUND', jws))]), [ok, ok])
  assert.equal(await coins(user), 0)
  assert.ok((await row(id)).refunded_at)
})

/** 退会した利用者の購入に支払いが残り、利用者は戻らない */
async function paidAfterDeletion(user: User, id: string) {
  const found = await row(id)
  assert.equal(found.user_id, user.id)
  assert.ok(found.paid_at)
  assert.deepEqual(await sql('SELECT id FROM users WHERE id = ?', user.id), [])
}

test('退会の途中と後に届いた取引は、残る購入の行に記録する', async () => {
  const during = await registeredUser()
  const duringId = await start(during)
  // 退会が Apple を待っている間に確認する
  const revoke = hold('POST /auth/revoke')
  const deleting = deleteAccount(during, `${during.sub}#code`)
  await revoke.arrived
  assert.deepEqual(await confirm(transaction(duringId)), ok)
  revoke.release()
  assert.equal((await deleting).status, 200)
  await paidAfterDeletion(during, duringId)

  const after = await registeredUser()
  const afterId = await start(after)
  assert.equal((await deleteAccount(after, `${after.sub}#code`)).status, 200)
  const jws = transaction(afterId)
  assert.deepEqual(await confirm(jws), ok)
  await paidAfterDeletion(after, afterId)
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  assert.ok((await row(afterId)).refunded_at)
})

// --- 信頼するルート ---

// Apple Root CA - G3
const APPLE_ROOT_SHA256 =
  '63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79'

const config = JSON.parse(readFileSync(new URL('../server/wrangler.json', import.meta.url), 'utf8'))

test('本番の設定が信頼するルートは、Apple のルート1枚だけ', () => {
  const certs = config.vars.APPLE_ROOT_CERTS.split(',')
  assert.equal(certs.length, 1)
  const root = new X509Certificate(Buffer.from(certs[0], 'base64'))
  assert.equal(root.fingerprint256, APPLE_ROOT_SHA256)
  assert.equal(root.ca, true)
  assert.ok(root.verify(root.publicKey))
  assert.ok(new Date(root.validFrom) <= new Date() && new Date() <= new Date(root.validTo))
  // 設定を替える別の環境は持たない
  assert.equal(config.env, undefined)
})

/** 信頼するルートの設定だけを変えた、もう1つのサーバー */
async function withRoots(roots: string | undefined, run: (other: Awaited<ReturnType<typeof startServer>>) => Promise<void>) {
  const { APPLE_ROOT_CERTS: _, ...vars } = store.vars
  const other = await startServer({ vars: { ...vars, ...(roots !== undefined && { APPLE_ROOT_CERTS: roots }) } })
  try {
    await run(other)
  } finally {
    await other.close()
  }
}

test('本番の設定のルートでは、試験用の認証局の署名は通らない', async () => {
  await withRoots(undefined, async (other) => {
    // 購入の行を入れて、断る理由をルートだけにする
    const id = randomUUID()
    await other.sql('INSERT INTO purchases (id, user_id, coins) VALUES (?, ?, 1)', id, randomUUID())
    const jws = transaction(id)
    assert.deepEqual(await confirm(jws, other.url), invalid)
    assert.deepEqual(await notify(notification('REFUND', jws), other.url), invalid)
    assert.deepEqual(await other.sql('SELECT paid_at, refunded_at FROM purchases'), [{ paid_at: null, refunded_at: null }])
  })
})

test('信頼するルートの設定が無いか壊れていれば 500（Apple が送り直す）', async () => {
  for (const roots of ['', 'broken']) {
    await withRoots(roots, async (other) => {
      const jws = transaction(randomUUID())
      assert.equal((await confirm(jws, other.url)).status, 500)
      assert.equal((await notify(notification('REFUND', jws), other.url)).status, 500)
    })
  }
})

test('返金の後に届いた扱わない種類の通知では、コインは戻らない', async () => {
  const { user, jws } = await bought()
  assert.deepEqual(await notify(notification('REFUND', jws)), ok)
  await new Promise((resolve) => setTimeout(resolve, 5))
  for (const type of ['CONSUMPTION_REQUEST', 'REFUND_DECLINED'])
    assert.deepEqual(await notify(notification(type, jws)), ok)
  assert.equal(await coins(user), 0)
})

test('署名の日時が反映済みと同じ通知は反映しない', async () => {
  const { user, jws } = await bought()
  const signedDate = Date.now()
  const at = (type: string) => signJws({ ...notificationPayload(type, jws), signedDate })
  assert.deepEqual(await notify(at('REFUND')), ok)
  assert.deepEqual(await notify(at('REFUND_REVERSED')), ok)
  assert.equal(await coins(user), 0)
})

test('署名の日時の無い返金の通知は断り、コインは変わらない', async () => {
  const { user, jws } = await bought()
  const unsigned = signJws({ ...notificationPayload('REFUND', jws), signedDate: undefined })
  assert.deepEqual(await notify(unsigned), invalid)
  assert.equal(await coins(user), 1)
})
