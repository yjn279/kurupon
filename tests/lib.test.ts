// 画面が呼ぶ関数（src/lib）を、端末の代役と手元のサーバーで通す
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { createApi, type Platform } from '../src/lib/api.ts'
import { ApiError } from '../src/lib/errors.ts'
import { platform } from '../src/lib/platform.web.ts'
import { startFront } from '../scripts/front.ts'
import { answerFor } from '../scripts/store.ts'
import {
  call,
  giveItem,
  insertMakes,
  placeSet,
  registeredUser,
  server,
  sql,
  store,
  tokenHash,
} from './helpers.ts'

const stored = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
} as Storage

const front = await startFront({ server, store })
after(front.close)
process.env.EXPO_PUBLIC_SERVER_URL = front.url
const lib = createApi(platform)

const look = (color: string) => ({ color, capsuleColor: color, shape: 'box' as const })

const fails = (run: Promise<unknown>, code: ApiError['code']) =>
  assert.rejects(run, (error) => error instanceof ApiError && error.code === code, code)

/** 端末に保存しているトークンと、その利用者の番号 */
async function saved() {
  const token = stored.get('token')!
  const [row] = await sql<{ id: string }>('SELECT user_id AS id FROM sessions WHERE token_hash = ?', tokenHash(token))
  return { token, userId: row?.id }
}
const usersOf = async (id: string) => await sql('SELECT id FROM users WHERE id = ?', id)

/** その受け口への依頼を横取りする。send は、サーバーに届けて返事を受け取る */
async function intercept(
  path: string,
  answer: (send: () => Promise<Response>) => Promise<Response>,
  run: () => Promise<void>,
) {
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) =>
    String(input).endsWith(path) ? answer(() => real(input, init)) : real(input, init)
  try {
    await run()
  } finally {
    globalThis.fetch = real
  }
}
/** サーバーには届くが、返事は届かない */
const unheard = async (send: () => Promise<Response>): Promise<Response> => {
  await send()
  throw new TypeError('offline')
}

/** 別の端末として、ログインの無い状態にする。Apple の口座は引き継ぐ */
function newDevice() {
  const appleId = stored.get('web-apple-id')!
  stored.clear()
  stored.set('web-apple-id', appleId)
}

test('匿名の無料の1回から、本登録、購入、作る、交換、退会までを通す', async () => {
  const other = await placeSet({ creator: await registeredUser() })
  await lib.startSession()
  assert.equal((await lib.getMe()).anonymous, true)

  const free = await lib.roll(platform.newId(), other.id, 'free')
  assert.deepEqual(await lib.listCapsules(), [free])
  const item = await lib.openCapsule(free.id)
  assert.equal(item.machineId, other.id)
  assert.equal(item.owned, 1)
  // 初めての日の無料は10回
  for (let n = 0; n < 9; n++) await lib.roll(platform.newId(), other.id, 'free')
  await fails(lib.roll(platform.newId(), other.id, 'free'), 'free_roll_used')
  await fails(lib.roll(platform.newId(), other.id, 'coin'), 'sign_in_required')
  await fails(lib.startSet(platform.newId(), '机', look('#193fff')), 'sign_in_required')
  await fails(lib.makeItem(platform.newId(), other.id, 'たこ焼き'), 'sign_in_required')
  await fails(lib.planSet(platform.newId(), other.id, 'たこ焼き'), 'sign_in_required')
  await fails(lib.buyCoins(1), 'sign_in_required')
  await fails(lib.roll(platform.newId(), randomUUID(), 'free'), 'machine_unavailable')

  assert.deepEqual(await lib.signInWithApple(), { leftBehind: 0 })
  assert.equal((await lib.getMe()).anonymous, false)
  assert.equal((await lib.getMachine(other.id))!.items.reduce((n, i) => n + i.owned, 0), 1)
  await fails(lib.roll(platform.newId(), other.id, 'coin'), 'not_enough_coins')

  await lib.buyCoins(10)
  assert.equal((await lib.getMe()).coins, 10)
  await lib.openCapsule((await lib.roll(platform.newId(), other.id, 'coin')).id)
  assert.equal((await lib.getMe()).coins, 9)
  await fails(lib.openCapsule(randomUUID()), 'not_owned')

  const set = platform.newId()
  await lib.startSet(set, '屋台', look('#193fff'))
  const words = ['たこ焼き', '扇風機', 'ラッコ', 'ポスト', '余り']
  const made = []
  for (const word of words) made.push(await lib.makeItem(platform.newId(), set, word))
  assert.deepEqual(made[0].recipe, answerFor('たこ焼き').recipe)
  assert.notDeepEqual(made[0].recipe, made[1].recipe)
  const remade = await lib.makeItem(platform.newId(), set, '扇風機', made[0].id)
  assert.equal(remade.id, made[0].id)
  await fails(lib.makeItem(platform.newId(), set, 'ねこ[断る]'), 'words_refused')
  await fails(lib.makeItem(platform.newId(), set, 'ねこ[混雑]'), 'make_failed')
  await fails(lib.submitSet(randomUUID()), 'invalid_set')

  await lib.removeItem(made[4].id)
  await lib.saveSet(set, {
    name: '夜の屋台',
    ...look('#ff2145'),
    items: made.slice(0, 4).map((i) => ({ id: i.id, name: i.name!, secret: false })),
  })
  await lib.submitSet(set)
  const mine = (await lib.myMachines()).find((m) => m.id === set)!
  assert.equal(mine.status, 'pending')
  assert.equal(mine.name, '夜の屋台')
  assert.equal(mine.items.length, 4)

  const spent = platform.newId()
  await lib.startSet(spent, '二台目', look('#193fff'))
  assert.equal((await lib.getMe()).coins, 3)
  await insertMakes(spent, 20, { done: true })
  await fails(lib.makeItem(platform.newId(), spent, 'たこ焼き'), 'make_limit')

  const planned = platform.newId()
  await lib.startSet(planned, '三台目', look('#193fff'))
  const slots = await lib.planSet(platform.newId(), planned, '忍者の7つ道具')
  assert.equal(slots.filter((slot) => !slot.secret).length, 7)
  const hidden = slots.find((slot) => slot.secret)!
  assert.equal((await lib.makeItem(platform.newId(), planned, hidden.words, undefined, hidden.secret)).secret, true)
  assert.equal((await lib.getMachine(planned))!.theme, '忍者の7つ道具')

  // 交換: 持っている品を出して取り消し、相手の募集に応じる
  const partner = await registeredUser()
  const { userId } = await saved()
  const [give, want] = other.items
  await giveItem({ id: userId, token: stored.get('token')! }, give.id)
  const id = platform.newId()
  await lib.offerTrade(id, give.id, want.id)
  await lib.offerTrade(id, give.id, want.id)
  const [offered] = (await lib.listTrades()).filter((t) => t.mine)
  assert.equal(offered.give.id, give.id)
  await lib.cancelTrade(offered.id)
  await lib.cancelTrade(offered.id)

  await giveItem(partner, want.id)
  await call(partner, 'offer_trade', { id: randomUUID(), give_item_id: want.id, want_item_id: give.id })
  const theirs = (await lib.listTrades()).find((t) => !t.mine && t.give.id === want.id)!
  assert.equal(theirs.canAccept, true)
  // 一覧で見た品と、募集の品が違えば、成立しない
  await fails(lib.acceptTrade(theirs.id, give.id, give.id), 'trade_unavailable')
  const got = await lib.acceptTrade(theirs.id, theirs.give.id, theirs.want.id)
  assert.equal(got.id, want.id)
  assert.deepEqual(await lib.acceptTrade(theirs.id, theirs.give.id, theirs.want.id), got)

  // 自分の募集が成立すると、見たことにするまで一覧に出る
  const sent = platform.newId()
  await lib.offerTrade(sent, want.id, give.id)
  await call(partner, 'accept_trade', { id: sent, give_item_id: want.id, want_item_id: give.id })
  assert.equal((await lib.listTrades()).find((t) => t.id === sent)!.done, true)
  await lib.seeTrade(sent)
  assert.ok((await lib.listTrades()).every((t) => t.id !== sent))

  await fails(lib.requestPayout(platform.newId(), 'a@example.com'), 'payout_too_small')
  await lib.reportMachine(other.id)
  await lib.blockCreator(other.id)

  await lib.deleteAccount()
  const after = await lib.getMe()
  assert.equal(after.anonymous, true)
  assert.equal(after.coins, 0)
  assert.deepEqual(await lib.listCapsules(), [])
})

test('使用中の口座でサインインすると、匿名の持ち物を引き継ぐ', async () => {
  const machine = await placeSet()
  stored.clear()
  await lib.startSession()
  await lib.openCapsule((await lib.roll(platform.newId(), machine.id, 'free')).id)
  await lib.signInWithApple()
  const { userId: id } = await saved()

  newDevice()
  await lib.startSession()
  await lib.roll(platform.newId(), machine.id, 'free')
  // 同じ日の無料が重なった1個は引き継がない
  assert.deepEqual(await lib.signInWithApple(), { leftBehind: 1 })
  assert.equal((await lib.getMe()).anonymous, false)
  assert.equal((await saved()).userId, id)
  assert.equal((await sql('SELECT id FROM capsules WHERE owner_id = ?', id)).length, 1)
})

test('引き継ぎの直後に通信が切れても、サインインをやり直せば口座に入れる', async () => {
  const machine = await placeSet()
  stored.clear()
  await lib.startSession()
  await lib.signInWithApple()
  const { userId: account } = await saved()

  // 返事を失ったまま、そのままやり直すか、開き直してからやり直す
  for (const reopen of [false, true]) {
    newDevice()
    await lib.startSession()
    await lib.roll(platform.newId(), machine.id, 'free')
    const { userId: anonymous } = await saved()
    await intercept('/auth/apple', unheard, () => fails(lib.signInWithApple(), 'network'))
    assert.deepEqual(await usersOf(anonymous), [])
    if (reopen) {
      await createApi(platform).startSession()
      assert.equal((await lib.getMe()).anonymous, true)
    }
    assert.deepEqual(await lib.signInWithApple(), { leftBehind: 0 })
    assert.equal((await saved()).userId, account)
    assert.equal((await lib.getMe()).anonymous, false)
  }
  // 口座が回した日の無料の品は、1日1個まで
  assert.equal((await lib.listCapsules()).length, 1)
})

test('本登録の返事だけが届かなくても、やり直すと同じ利用者のまま本登録になる', async () => {
  stored.clear()
  await lib.startSession()
  const before = await saved()
  await intercept('/auth/apple', unheard, () => fails(lib.signInWithApple(), 'network'))
  assert.deepEqual(await lib.signInWithApple(), { leftBehind: 0 })
  assert.deepEqual(await saved(), before)
  assert.equal((await lib.getMe()).anonymous, false)
})

/** 退会の返事だけを失う */
const withdrawUnheard = (app: typeof lib) =>
  intercept('/account/delete', unheard, () => fails(app.deleteAccount(), 'network'))

test('退会の返事だけが届かなくても、もう一度呼べば終わる', async () => {
  stored.clear()
  await lib.startSession()
  await lib.signInWithApple()
  const { userId } = await saved()

  let sent = 0
  const apple = platform.apple
  await intercept(
    '/account/delete',
    async (send) => {
      sent++
      return unheard(send)
    },
    async () => {
      await fails(lib.deleteAccount(), 'network')
      platform.apple = () => assert.fail('利用者が消えた後は、Apple の確認をしない')
      try {
        await lib.deleteAccount()
      } finally {
        platform.apple = apple
      }
    },
  )
  assert.equal(sent, 1)
  assert.notEqual((await saved()).userId, userId)
  assert.equal((await lib.getMe()).anonymous, true)
})

test('購入の失敗は名前で分かれ、確認に失敗した取引は次の watchPurchases で残高に入る', async () => {
  stored.clear()
  await lib.startSession()
  await lib.signInWithApple()

  for (const [outcome, code] of [
    ['cancel', 'purchase_cancelled'],
    ['pending', 'purchase_pending'],
  ] as const) {
    stored.set('web-store', outcome)
    await fails(lib.buyCoins(1), code)
  }
  stored.delete('web-store')

  const wrongPrice: Platform = { ...platform, product: async () => ({ price: 120, currency: 'JPY' }) }
  await fails(createApi(wrongPrice).buyCoins(1), 'store_unavailable')

  const real = globalThis.fetch
  globalThis.fetch = (input, init) =>
    String(input).endsWith('/purchases/confirm') ? Promise.reject(new TypeError('offline')) : real(input, init)
  try {
    await fails(lib.buyCoins(1), 'purchase_unconfirmed')
  } finally {
    globalThis.fetch = real
  }
  assert.equal((await lib.getMe()).coins, 0)
  assert.equal((await platform.unfinished()).length, 1)

  await new Promise<void>((resolve, reject) => {
    const stop = lib.watchPurchases(() => (stop(), resolve()), reject)
  })
  assert.equal((await lib.getMe()).coins, 1)
  assert.equal((await platform.unfinished()).length, 0)

  stored.set('web-unfinished', JSON.stringify(['偽の取引']))
  const error = await new Promise<ApiError>((resolve) => {
    const stop = lib.watchPurchases(() => {}, (error) => (stop(), resolve(error)))
  })
  assert.equal(error.code, 'purchase_invalid')
  assert.equal((await platform.unfinished()).length, 1)

  const { userId } = await saved()
  for (let i = 0; i < 10; i++)
    await sql(
      'INSERT INTO purchases (id, user_id, coins, paid_at) VALUES (?, ?, 10, ?)',
      randomUUID(),
      userId,
      new Date().toISOString(),
    )
  await fails(lib.buyCoins(1), 'monthly_limit')
})

// 購入の確認は、実行環境の上限で打ち切られたり、応答が届かなかったりする
const lost: [name: string, reaches: boolean, answer: () => Response][] = [
  ['残高に入れる前に打ち切られる', false, () => new Response(null, { status: 503 })],
  ['残高に入れた後に打ち切られる', true, () => new Response('Internal Server Error', { status: 500 })],
  ['残高に入れた後に応答が届かない', true, () => { throw new TypeError('offline') }],
]

for (const [name, reaches, answer] of lost) {
  test(`確認が${name}取引は完了にせず、claimCoins で届け直すとコインがちょうど1回入る`, async () => {
    stored.clear()
    await lib.startSession()
    await lib.signInWithApple()

    const real = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      if (!String(input).endsWith('/purchases/confirm')) return real(input, init)
      if (reaches) assert.equal((await real(input, init)).status, 200)
      return answer()
    }
    try {
      await fails(lib.buyCoins(1), 'purchase_unconfirmed')
      await fails(lib.claimCoins(), 'purchase_unconfirmed')
    } finally {
      globalThis.fetch = real
    }
    assert.equal((await lib.getMe()).coins, reaches ? 1 : 0)
    assert.equal((await platform.unfinished()).length, 1)

    await lib.claimCoins()
    assert.equal((await lib.getMe()).coins, 1)
    assert.equal((await platform.unfinished()).length, 0)
  })
}

test('利用者を作り直すときだけ、端末に残した物を捨てる合図が出る', async () => {
  let forgotten = 0
  /** アプリを開き直す */
  const launch = () => {
    const app = createApi(platform)
    app.onNewUser(() => forgotten++)
    return app
  }
  stored.clear()
  let app = launch()
  await app.startSession()
  forgotten = 0
  // 匿名の利用者が Apple でサインインし、開き直しても、残した物は使い続ける
  await app.signInWithApple()
  await launch().startSession()
  newDevice()
  app = launch()
  await app.startSession()
  forgotten = 0
  await app.signInWithApple()
  await launch().startSession()
  assert.equal(forgotten, 0)

  // 退会の返事が届かずに閉じて、開き直す
  await withdrawUnheard(app)
  assert.equal(forgotten, 0)
  await launch().startSession()
  assert.equal(forgotten, 1)

  // 別の端末で退会した
  await sql('DELETE FROM users WHERE id = ?', (await saved()).userId)
  await launch().startSession()
  assert.equal(forgotten, 2)

  // 退会の直後の読み込みの前に捨て終わっている
  app = launch()
  await app.startSession()
  await app.deleteAccount()
  assert.equal(forgotten, 3)
})

test('サーバーが返した失敗は unexpected で、network と分け、トークンは残る', async () => {
  stored.clear()
  await lib.startSession()
  const token = stored.get('token')
  const real = globalThis.fetch
  const replies: [string, number, ApiError['code']][] = [
    ['Internal Server Error', 500, 'unexpected'],
    // 始め直すのは 401 の時だけ
    ['{"error":"session_lost"}', 503, 'session_lost'],
    ['{"error":"sign_in_required"}', 401, 'sign_in_required'],
  ]
  for (const [body, status, code] of replies) {
    globalThis.fetch = async () => new Response(body, { status })
    try {
      const runs = [lib.startSession, lib.getMe, () => lib.makeItem(randomUUID(), randomUUID(), 'たこ焼き')]
      for (const run of runs) {
        await fails(run(), code)
      }
    } finally {
      globalThis.fetch = real
    }
    assert.equal(stored.get('token'), token)
  }
})

test('サーバーに届かなければ network で、トークンは残る', async () => {
  stored.clear()
  await lib.startSession()
  const token = stored.get('token')
  process.env.EXPO_PUBLIC_SERVER_URL = 'http://127.0.0.1:1'
  const offline = createApi(platform)
  process.env.EXPO_PUBLIC_SERVER_URL = front.url
  await fails(offline.startSession(), 'network')
  await fails(offline.getMe(), 'network')
  await fails(offline.makeItem(randomUUID(), randomUUID(), 'たこ焼き'), 'network')
  // 返事の途中で切れても network
  await intercept(
    '/rpc/my_state',
    async () => new Response(new ReadableStream({ start: (body) => body.error(new TypeError('offline')) })),
    () => fails(lib.startSession(), 'network'),
  )
  assert.equal(stored.get('token'), token)
  stored.clear()
  await fails(offline.startSession(), 'network')
})

test('消えた利用者のログインで起動すると、新しい匿名の利用者で始まる', async () => {
  // 起動は、端末の保存を読み直す createApi で表す
  for (const launch of [() => createApi(platform), () => lib]) {
    stored.clear()
    await lib.startSession()
    await lib.signInWithApple()
    const { userId } = await saved()
    await sql('DELETE FROM users WHERE id = ?', userId)
    // 起動の前の呼び出しは、失敗するだけでトークンを残す
    const token = stored.get('token')
    const app = launch()
    assert.equal(stored.get('token'), token)
    await app.startSession()
    assert.notEqual((await saved()).userId, userId)
    assert.equal((await app.getMe()).anonymous, true)
  }
})

test('電波が無い起動では、network を投げてログインを残す', async () => {
  stored.clear()
  await lib.startSession()
  await lib.signInWithApple()
  const before = await saved()
  const real = globalThis.fetch
  globalThis.fetch = async () => {
    throw new TypeError('offline')
  }
  try {
    await fails(createApi(platform).startSession(), 'network')
  } finally {
    globalThis.fetch = real
  }
  assert.deepEqual(await saved(), before)
  await createApi(platform).startSession()
  assert.deepEqual(await saved(), before)
})

test('返事を待つ間に別のトークンに替わっていれば、そのトークンは捨てない', async () => {
  stored.clear()
  await lib.startSession()
  const { userId, token: other } = await saved()
  stored.set('token', '0'.repeat(64))
  await intercept(
    '/rpc/my_state',
    async (send) => {
      const reply = await send()
      stored.set('token', other)
      return reply
    },
    () => fails(lib.startSession(), 'session_lost'),
  )
  assert.deepEqual(await saved(), { token: other, userId })
})

test('使っている途中でログインが古くなると、1回だけ始め直し、失敗した操作は送り直さない', async () => {
  const machine = await placeSet()
  stored.clear()
  const app = createApi(platform)
  const restarts: Promise<void>[] = []
  app.onSessionLost((restarted) => restarts.push(restarted))
  await app.startSession()
  const { userId } = await saved()
  await sql('DELETE FROM users WHERE id = ?', userId)

  await Promise.all(
    [app.getMe(), app.listCapsules(), app.roll(platform.newId(), machine.id, 'free')].map((run) =>
      fails(run, 'session_lost'),
    ),
  )
  assert.equal(restarts.length, 1)
  await restarts[0]
  assert.notEqual((await saved()).userId, userId)
  assert.deepEqual(await app.listCapsules(), [])
  assert.equal((await app.getMe()).freeRolls, 10)
})

test('返事が来なければ時間切れで network。言葉から作る依頼は、サーバーの上限より長く待つ', async (t) => {
  stored.clear()
  await lib.startSession()
  const token = stored.get('token')
  const real = globalThis.fetch
  globalThis.fetch = (_, init) =>
    new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let made = false
    const making = fails(lib.makeItem(randomUUID(), randomUUID(), 'たこ焼き'), 'network').then(() => (made = true))
    const reading = fails(lib.getMe(), 'network')
    t.mock.timers.tick(20_000)
    await reading
    // サーバーが AI を待つ上限（50秒）では、まだ待っている
    t.mock.timers.tick(30_000)
    await new Promise(setImmediate)
    assert.equal(made, false)
    t.mock.timers.tick(10_000)
    await making
  } finally {
    globalThis.fetch = real
  }
  assert.equal(stored.get('token'), token)
})

test('回数の制限は rate_limited', async () => {
  stored.clear()
  const real = globalThis.fetch
  globalThis.fetch = async () => new Response('{"error":"rate_limited"}', { status: 429 })
  try {
    await fails(lib.startSession(), 'rate_limited')
  } finally {
    globalThis.fetch = real
  }
})

test('トークンは Authorization ヘッダーだけで送り、URL、本文、エラー、サーバーの記録に出ない', async () => {
  stored.clear()
  const tokens = new Set<string>()
  const sent: string[] = []
  const errors: unknown[] = []
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    sent.push(String(input), String(init?.body))
    const header = new Headers(init?.headers).get('Authorization')
    if (header) tokens.add(header.slice('Bearer '.length))
    return real(input, init)
  }
  try {
    await lib.startSession()
    await lib.signInWithApple()
    await lib.getMe()
    await lib.openCapsule(randomUUID()).catch((error) => errors.push(error, error.cause))
    await lib.deleteAccount()
    await lib.getMe()
  } finally {
    globalThis.fetch = real
  }
  assert.equal(errors.length, 2)
  assert.equal(tokens.size, 2)
  const seen = [...sent, ...errors.map(String), ...server.logs()].join('\n')
  for (const token of tokens) assert.ok(!seen.includes(token))
})
