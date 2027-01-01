// 見本版の代役のうち、交換の決まり
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApi } from '../src/lib/demo/api.ts'
import seed from '../src/lib/demo/demo-seed.json' with { type: 'json' }
import { ApiError } from '../src/lib/errors.ts'
import { readCode } from '../src/lib/model.ts'

const stored = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
} as Storage

let ids = 0
const platform = { newId: () => `new-${ids++}` } as Parameters<typeof createApi>[0]
/** 端末に state を残して、アプリを開く */
function open(state?: object) {
  stored.clear()
  if (state) stored.set('kurupon-demo', JSON.stringify(state))
  return createApi(platform)
}

const official = (set: number, item: number) => `00000000-0000-4000-8000-00000000${set}00${item}`
const seller = (item: number) => `00000000-0000-4000-9000-0000000001${String(item).padStart(2, '0')}`

/** 開けて持っている品 */
const held = (itemId: string, id: string, owner = 'me') => ({
  id,
  itemId,
  owner,
  pulled: false,
  freeOn: null,
  yen: 0,
  createdAt: '2027-01-01T00:00:00Z',
  opened: true,
})
const posted = (id: string, capsuleId: string, wantItemId: string, createdAt: string, by = 'seller') => ({
  id,
  by,
  capsuleId,
  wantItemId,
  createdAt,
  acceptedBy: null,
  seen: false,
})
const state = (capsules: object[], trades: object[]) => ({
  anonymous: false,
  sets: [],
  capsules,
  purchases: [],
  trades,
  makes: {},
  payouts: {},
  blocked: false,
  wants: [] as string[],
  friend: true,
  gifted: true,
  made: 0,
})

const fails = (run: Promise<unknown>, code: ApiError['code']) =>
  assert.rejects(run, (error) => error instanceof ApiError && error.code === code, code)

test('他人の募集は、応じられる、出る品がほしい物、渡す品が2個以上、新しい、の順', async () => {
  const [wanted, plain, double, single, none] = [seller(0), seller(1), seller(2), seller(3), seller(4)]
  const offers = [
    [wanted, double],
    [wanted, single],
    [plain, double],
    [plain, single],
    [wanted, none],
    [plain, none],
    [plain, none],
  ]
  const app = open(
    state(
      [
        held(double, 'd1'),
        held(double, 'd2'),
        held(single, 's1'),
        ...offers.map(([give], i) => held(give, `c${i}`, 'seller')),
      ],
      offers.map(([, want], i) => posted(`t${i}`, `c${i}`, want, `2027-01-01T00:00:0${i}Z`)),
    ),
  )
  await app.setWant(wanted, true)
  assert.deepEqual(
    (await app.listTrades()).map((t) => t.id),
    ['t0', 't1', 't2', 't3', 't4', 't6', 't5'],
  )
})

test('ほしいの印は開き直しても残り、外せて、退会で消える', async () => {
  const app = open()
  const wanted = async (of: typeof app) =>
    (await of.myMachines()).flatMap((m) => m.items).filter((i) => i.wanted)
  await app.setWant(official(1, 7), true)
  const reopened = createApi(platform)
  // 持っていないシークレットに付けても、名前は返さない
  assert.deepEqual((await wanted(reopened)).map((i) => [i.id, i.name]), [[official(1, 7), null]])
  await reopened.setWant(official(1, 7), false)
  assert.deepEqual(await wanted(reopened), [])
  await reopened.setWant(official(1, 1), true)
  await reopened.deleteAccount()
  assert.deepEqual(await wanted(reopened), [])
})

test('サインインすると、シークレット同士の交換を試せる。定番との募集は作れない', async () => {
  const app = open()
  await app.startSession()
  assert.deepEqual(await app.listCapsules(), [])
  await app.signInWithApple()
  await app.signInWithApple()
  const [capsule, ...rest] = await app.listCapsules()
  assert.deepEqual(rest, [])
  const mine = await app.openCapsule(capsule.id)
  assert.equal(mine.secret, true)

  const trade = (await app.listTrades()).find((t) => t.canAccept)!
  assert.deepEqual([trade.want.id, trade.give.secret, trade.give.name], [mine.id, true, null])
  // 用意した募集は、どれも同じ種類どうし
  assert.ok((await app.listTrades()).every((t) => t.give.secret === t.want.secret))
  await fails(app.offerTrade('mixed', mine.id, official(1, 1)), 'trade_unavailable')
  // 受け取った品が、名前つきで返る。送り直しても同じ
  const got = await app.acceptTrade(trade.id)
  assert.deepEqual([got.id, got.owned, got.name !== null], [trade.give.id, 1, true])
  assert.deepEqual(await app.acceptTrade(trade.id), got)
  await fails(app.offerTrade('mixed', got.id, official(1, 1)), 'trade_unavailable')
  await app.offerTrade('secrets', got.id, mine.id)
})

test('前の状態は、開いた時に一度だけ直し、シークレットと定番の募集が消えて、出していた品はまた出せる', async () => {
  const [plain, other, secret] = [official(1, 1), official(1, 2), official(1, 7)]
  const { wants: _wants, friend: _friend, gifted: _gifted, ...old } = state(
    [held(plain, 'mine'), held(seller(0), 'theirs', 'seller')],
    [posted('mixed', 'mine', secret, '2027-01-01T00:00:00Z', 'me'), posted('kept', 'theirs', seller(1), '2027-01-01T00:00:00Z')],
  )
  open(old)
  const app = createApi(platform)
  const trades = await app.listTrades()
  assert.deepEqual(trades.map((t) => t.id).sort(), [seed.trades[1].id, 'kept'].sort())
  assert.equal((await app.listCapsules()).length, 1)
  const [friend] = await app.listFriends()
  assert.ok((await app.friendShelf(friend.id)).machines.length)
  await app.offerTrade('again', plain, other)
})

test('呼び名は、言葉を選び直せて、開き直しても残り、ほかの人の募集に出る', async () => {
  const app = open()
  await fails(app.myProfile(), 'sign_in_required')
  await app.signInWithApple()
  const { nickname } = await app.myProfile()
  assert.deepEqual((await createApi(platform).myProfile()).nickname, nickname)
  const chosen = (await app.setNickname(1, 2)).nickname
  assert.deepEqual([chosen.first, chosen.second], [1, 2])
  assert.deepEqual((await app.setNickname(1, 2)).nickname, chosen)
  assert.ok((await app.listTrades()).every((t) => t.nickname?.number === 27))
})

test('初めから友だちが1人いて棚を見られ、やめた後は合言葉で戻り、ブロックすると募集も出ない', async () => {
  const app = open()
  assert.deepEqual(await app.listFriends(), [])
  await app.signInWithApple()
  const [friend] = await app.listFriends()
  assert.equal(friend.friend, true)
  const items = (await app.friendShelf(friend.id)).machines.flatMap((m) => m.items)
  assert.ok(items.length >= 4 && items.some((i) => i.secret && i.name === null))

  await app.removeFriend(friend.id)
  assert.deepEqual(await app.listFriends(), [])
  await fails(app.friendShelf(friend.id), 'friend_unavailable')
  await fails(app.addFriend((await app.myProfile()).code), 'code_unavailable')
  assert.deepEqual(await app.addFriend('kaeru234'), { friend: true })

  await app.blockFriend(friend.id)
  assert.deepEqual([await app.listFriends(), await app.listTrades()], [[], []])
  await fails(app.addFriend('KAERU234'), 'code_unavailable')
})

test('合言葉は、貼り付けた文や全角からも読み取る', () => {
  assert.equal(readCode('くるポンの合言葉は KAERU234 です。「こうかん」の「友だち」に入れてね。'), 'KAERU234')
  assert.equal(readCode(' ｋａｅｒｕ２３４ '), 'KAERU234')
  assert.equal(readCode('みじかい'), 'みじかい')
})

test('見本版は40台で、一覧は新しい順に24台ずつ。続きを読むと重なりも抜けもなく、どこに並ぶかは開き直しても同じ', async () => {
  const app = open()
  const first = await app.listMachines()
  assert.deepEqual([first.machines.length, first.total], [24, 40])
  assert.deepEqual(
    first.machines.slice(0, 6).map(({ name }) => name),
    ['まちかど雑貨', 'いろいろなカエル', 'ちいさな食品サンプル', '押したくなるボタン', 'なつかしの遊び', 'コップのお客さん'],
  )
  const rest = await app.listMachines(undefined, first.next!)
  assert.deepEqual([rest.machines.length, rest.next, rest.total, rest.labels], [16, null, undefined, undefined])
  const ids = [...first.machines, ...rest.machines].map(({ id }) => id)
  assert.equal(new Set(ids).size, 40)
  assert.deepEqual((await open().listMachines()).machines, first.machines)
})

test('見本版は大分類と小分類で絞れて、ブロックした作った人の機械は数にも出ない', async () => {
  const app = open()
  const { labels, total } = await app.listMachines()
  const food = labels!.find(({ name }) => name === 'たべもの')!
  const sweets = labels!.find(({ name }) => name === 'おやつ')!
  assert.equal((await app.listMachines(food.id)).machines.length, food.machines)
  assert.equal((await app.listMachines(sweets.id)).machines.length, sweets.machines)
  assert.ok(labels!.every(({ machines }) => machines > 0))

  const seller = '00000000-0000-4000-9000-000000000001'
  await app.blockCreator(seller)
  const after = await app.listMachines()
  assert.equal(after.total, total! - 1)
  assert.ok(!after.machines.some(({ id }) => id === seller))
  assert.equal(await app.getMachine(seller), null)
})

test('見本版の手元の機械は、新しい24台と、品を持つか「ほしい」を付けた機械', async () => {
  const app = open()
  const { next } = await app.listMachines()
  const older = (await app.listMachines(undefined, next!)).machines.at(-1)!
  const mine = async () => (await app.myMachines()).map(({ id }) => id)
  assert.ok(!(await mine()).includes(older.id))
  await app.setWant((await app.getMachine(older.id))!.items[0].id, true)
  assert.ok((await mine()).includes(older.id))
})
