// 画面が呼ぶ関数（src/lib）を、確認用の Web の代役で通す。npm run server と npm run store を使う
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createApi, type Platform } from '../src/lib/api.ts'
import { ApiError } from '../src/lib/errors.ts'
import { platform } from '../src/lib/platform.web.ts'
import { answerFor } from '../scripts/store.ts'
import { admin, apiUrl, call, giveItem, placeSet, publishableKey, registeredUser, look } from './helpers.ts'

const stored = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
} as Storage

process.env.EXPO_PUBLIC_SUPABASE_URL = apiUrl
process.env.EXPO_PUBLIC_SUPABASE_KEY = publishableKey
const lib = createApi(platform)

const fails = (run: Promise<unknown>, code: ApiError['code']) =>
  assert.rejects(run, (error) => error instanceof ApiError && error.code === code, code)

/** 別の端末として、ログインの無い状態にする。Apple の口座は引き継ぐ */
function newDevice() {
  const appleId = stored.get('web-apple-id')!
  stored.clear()
  stored.set('web-apple-id', appleId)
}

async function userId() {
  const machine = platform.newId()
  await lib.startSet(machine, '印', look('#ffffff'))
  const { data } = await admin.from('sets').select('creator_id').eq('id', machine).single()
  return { id: data!.creator_id as string, machine }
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
  // 初めての日の無料は3回
  await lib.roll(platform.newId(), other.id, 'free')
  await lib.roll(platform.newId(), other.id, 'free')
  await fails(lib.roll(platform.newId(), other.id, 'free'), 'free_roll_used')
  await fails(lib.roll(platform.newId(), other.id, 'coin'), 'sign_in_required')
  await fails(lib.startSet(platform.newId(), '机', look('#193fff')), 'sign_in_required')
  await fails(lib.makeItem(platform.newId(), other.id, 'たこ焼き'), 'sign_in_required')
  await fails(lib.planSet(platform.newId(), other.id, 'たこ焼き'), 'sign_in_required')
  await fails(lib.buyCoins(1), 'sign_in_required')
  await fails(lib.roll(platform.newId(), randomUUID(), 'free'), 'machine_unavailable')

  assert.deepEqual(await lib.signInWithApple(), { leftBehind: 0 })
  assert.equal((await lib.getMe()).anonymous, false)
  assert.equal((await lib.listMachines()).find((m) => m.id === other.id)!.items.reduce((n, i) => n + i.owned, 0), 1)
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
  const mine = (await lib.listMachines()).find((m) => m.id === set)!
  assert.equal(mine.status, 'pending')
  assert.equal(mine.name, '夜の屋台')
  assert.equal(mine.items.length, 4)

  const spent = platform.newId()
  await lib.startSet(spent, '二台目', look('#193fff'))
  assert.equal((await lib.getMe()).coins, 6)
  await admin.from('makes').insert(Array.from({ length: 20 }, () => ({ id: randomUUID(), set_id: spent, done_at: new Date().toISOString() })))
  await fails(lib.makeItem(platform.newId(), spent, 'たこ焼き'), 'make_limit')

  const planned = platform.newId()
  await lib.startSet(planned, '三台目', look('#193fff'))
  const slots = await lib.planSet(platform.newId(), planned, '忍者の7つ道具')
  assert.equal(slots.filter((slot) => !slot.secret).length, 7)
  const hidden = slots.find((slot) => slot.secret)!
  assert.equal((await lib.makeItem(platform.newId(), planned, hidden.words, undefined, hidden.secret)).secret, true)
  assert.equal((await lib.listMachines()).find((m) => m.id === planned)!.theme, '忍者の7つ道具')

  // 交換: 持っている品を出して取り消し、相手の募集に応じる
  const partner = await registeredUser()
  const { id: me } = await userId()
  const [give, want] = other.items
  const { error } = await admin.from('capsules').insert({ item_id: give.id, owner_id: me, opened_at: new Date().toISOString() })
  assert.ifError(error)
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
  await lib.acceptTrade(theirs.id)
  await lib.acceptTrade(theirs.id)

  // 自分の募集が成立すると、見たことにするまで一覧に出る
  const sent = platform.newId()
  await lib.offerTrade(sent, want.id, give.id)
  await call(partner, 'accept_trade', { id: sent })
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
  const { id } = await userId()

  newDevice()
  await lib.startSession()
  await lib.roll(platform.newId(), machine.id, 'free')
  // 同じ日の無料が重なった1個は引き継がない
  assert.deepEqual(await lib.signInWithApple(), { leftBehind: 1 })
  assert.equal((await lib.getMe()).anonymous, false)
  const { count } = await admin.from('capsules').select('*', { count: 'exact', head: true }).eq('owner_id', id)
  assert.equal(count, 1)
})

test('引き継ぎの直後に通信が切れても、サインインをやり直せば口座に入れる', async () => {
  const machine = await placeSet()
  stored.clear()
  await lib.startSession()
  await lib.signInWithApple()

  newDevice()
  await lib.startSession()
  await lib.roll(platform.newId(), machine.id, 'free')
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const response = await real(input, init)
    if (String(input).endsWith('/rpc/adopt_anonymous')) throw new TypeError('offline')
    return response
  }
  try {
    await fails(lib.signInWithApple(), 'network')
  } finally {
    globalThis.fetch = real
  }
  assert.deepEqual(await lib.signInWithApple(), { leftBehind: 0 })
  assert.equal((await lib.getMe()).anonymous, false)
  assert.equal((await lib.listCapsules()).length, 1)
})

/** 端末に保存しているログイン */
const saved = () => {
  const [key, value] = [...stored].find(([key]) => key.endsWith('-auth-token'))!
  return { key, value, userId: JSON.parse(value).user.id as string }
}

/** 保存しているログインの期限を切らす */
function expire() {
  const { key, value } = saved()
  stored.set(key, JSON.stringify({ ...JSON.parse(value), expires_at: 1 }))
}

test('退会の返事だけが届かなくても、もう一度呼べば終わる', async () => {
  stored.clear()
  await lib.startSession()
  await lib.signInWithApple()
  const { userId } = saved()

  let sent = 0
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const response = await real(input, init)
    if (String(input).endsWith('/delete-account')) {
      sent++
      throw new TypeError('offline')
    }
    return response
  }
  const apple = platform.apple
  try {
    await fails(lib.deleteAccount(), 'network')
    platform.apple = () => assert.fail('利用者が消えた後は、Apple の確認をしない')
    await lib.deleteAccount()
  } finally {
    globalThis.fetch = real
    platform.apple = apple
  }
  assert.equal(sent, 1)
  assert.notEqual(saved().userId, userId)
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
    String(input).endsWith('/confirm-purchase') ? Promise.reject(new TypeError('offline')) : real(input, init)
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

  const { id } = await userId()
  const paid_at = new Date().toISOString()
  await admin.from('purchases').insert(Array.from({ length: 10 }, () => ({ user_id: id, coins: 10, paid_at })))
  await fails(lib.buyCoins(1), 'monthly_limit')
})

// confirm-purchase は、実行環境の上限で打ち切られたり、応答が届かなかったりする
const lost: [name: string, reaches: boolean, answer: () => Response][] = [
  ['残高に入れる前に打ち切られる', false, () => new Response(null, { status: 546 })],
  ['残高に入れた後に打ち切られる', true, () => new Response(null, { status: 546 })],
  ['残高に入れた後に応答が届かない', true, () => { throw new TypeError('offline') }],
]

for (const [name, reaches, answer] of lost) {
  test(`確認が${name}取引は完了にせず、claimCoins で届け直すとコインがちょうど1回入る`, async () => {
    stored.clear()
    await lib.startSession()
    await lib.signInWithApple()

    const real = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      if (!String(input).endsWith('/confirm-purchase')) return real(input, init)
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
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const response = await real(input, init)
    if (String(input).endsWith('/delete-account')) throw new TypeError('offline')
    return response
  }
  try {
    await fails(app.deleteAccount(), 'network')
  } finally {
    globalThis.fetch = real
  }
  assert.equal(forgotten, 0)
  await launch().startSession()
  assert.equal(forgotten, 1)

  // 別の端末で退会した
  assert.ifError((await admin.auth.admin.deleteUser(saved().userId)).error)
  await launch().startSession()
  assert.equal(forgotten, 2)

  // 退会の直後の読み込みの前に捨て終わっている
  app = launch()
  await app.startSession()
  await app.deleteAccount()
  assert.equal(forgotten, 3)
})

test('サーバーが返した失敗は unexpected で、network と分ける', async () => {
  stored.clear()
  await lib.startSession()
  const real = globalThis.fetch
  globalThis.fetch = async () => new Response('{}', { status: 503 })
  try {
    // ログインの確かめ、データベースの関数、Edge Function
    for (const run of [lib.startSession, lib.getMe, () => lib.makeItem(randomUUID(), randomUUID(), 'たこ焼き')]) {
      await fails(run(), 'unexpected')
    }
  } finally {
    globalThis.fetch = real
  }
})

test('サーバーに届かなければ network', async () => {
  stored.clear()
  await lib.startSession()
  // 接続先の名前が同じなので、保存したログインは読める
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
  const offline = createApi(platform)
  process.env.EXPO_PUBLIC_SUPABASE_URL = apiUrl
  await fails(offline.startSession(), 'network')
  await fails(offline.getMe(), 'network')
  await fails(offline.makeItem(randomUUID(), randomUUID(), 'たこ焼き'), 'network')
  stored.clear()
  await fails(offline.startSession(), 'network')
})

// ここから下は最後に置く。期限切れのまま電波が無いと、lib の自動の更新が試し直しを続けて、後の試験に混ざる
// 起動は、端末の保存を読み直す createApi で表す
for (const [when, age] of [
  ['期限内', () => {}],
  ['期限切れ', expire],
] as const) {
  test(`消えた利用者のログイン（${when}）で起動すると、新しい匿名の利用者で始まる`, async () => {
    for (const launch of [() => createApi(platform), () => lib]) {
      stored.clear()
      await lib.startSession()
      const { userId } = saved()
      assert.ifError((await admin.auth.admin.deleteUser(userId)).error)
      age()
      const app = launch()
      await app.startSession()
      assert.notEqual(saved().userId, userId)
      assert.equal((await app.getMe()).anonymous, true)
    }
  })

  test(`電波が無い起動（${when}）では、network を投げてログインを残す`, async () => {
    stored.clear()
    await lib.startSession()
    age()
    const { value } = saved()
    const real = globalThis.fetch
    globalThis.fetch = async () => {
      throw new TypeError('offline')
    }
    try {
      await fails(createApi(platform).startSession(), 'network')
    } finally {
      globalThis.fetch = real
    }
    assert.equal(saved().value, value)
  })
}
