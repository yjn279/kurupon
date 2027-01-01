// 見本用のサーバーの代役。決まりは supabase/migrations と同じで、状態は端末の中に持つ
import type { Platform } from '../api.ts'
import { ApiError } from '../errors.ts'
import {
  COIN_YEN,
  CREATOR_YEN,
  MONTHLY_LIMIT_YEN,
  PAYOUT_MIN_YEN,
  SET_COINS,
  SET_MAKES,
  SHAPES,
  freeState,
  jstDate,
  type Capsule,
  type Cursor,
  type Friend,
  type FriendShelf,
  type Item,
  type Look,
  type Machine,
  type MachinePage,
  type Me,
  NICKNAME_FIRST,
  NICKNAME_SECOND,
  type Nickname,
  type Profile,
  type Recipe,
  type SetDraft,
  type Slot,
  type Trade,
} from '../model.ts'
import { LABELS, labelsOf } from './labels.ts'
import seed from './demo-seed.json' with { type: 'json' }

type Who = 'me' | 'seller' | 'official'
type StoredItem = { id: string; name: string; secret: boolean; words: string | null; recipe: Recipe }
type StoredSet = Look & {
  id: string
  creator: Who
  name: string
  status: Machine['status']
  createdAt: string
  items: StoredItem[]
  /** 運営の機械のラベル */
  labels?: number[]
}
type StoredCapsule = {
  id: string
  itemId: string
  owner: Who
  /** 利用者が回した物 */
  pulled: boolean
  freeOn: string | null
  yen: number
  createdAt: string
  opened: boolean
}
type StoredTrade = {
  id: string
  by: Who
  capsuleId: string
  wantItemId: string
  createdAt: string
  acceptedBy: Who | null
  seen: boolean
}
type State = {
  anonymous: boolean
  /** 利用者が作ったセット。paidCoins は、作るときに払った枚数。theme と slots は、題材が決まったセットだけ */
  sets: (StoredSet & { paidCoins: number; theme?: string; slots?: Slot[] })[]
  capsules: StoredCapsule[]
  purchases: { coins: number; at: string }[]
  trades: StoredTrade[]
  makes: Record<string, { setId: string; done: boolean; itemId?: string }>
  payouts: Record<string, number>
  blocked: boolean
  /** 「ほしい」の印を付けた品 */
  wants: string[]
  /** 呼び名。必要になった時に決める */
  nickname?: Nickname
  /** 売り手と友だち */
  friend: boolean
  /** サインインした利用者に、交換を試すシークレットのカプセルを渡した */
  gifted?: boolean
  /** 言葉から作った品の通し番号 */
  made: number
}

const KEY = 'kurupon-demo'
const seeded = seed.sets as unknown as StoredSet[]

/** 足す機械の色の名前と色 */
const PAINTS = [
  ['そらいろ', '#31caff'],
  ['ももいろ', '#ff6fae'],
  ['わかくさ', '#8fd14f'],
  ['ゆうやけ', '#ff8a2a'],
  ['すみれ', '#8a5cff'],
  ['あさぎ', '#00a7a0'],
  ['こはく', '#d99100'],
]
const operators = seeded.filter(({ creator }) => creator === 'official')
/**
 * ラベルをたどることと続きを読むことを試せるように、運営の機械の色と名前を変えた物を足して40台にする。
 * 端末には残さず、番号はいつも同じ。運営の5台より古いので、後ろに並ぶ
 */
const extraSets: StoredSet[] = Array.from({ length: 34 }, (_, n) => {
  const source = operators[n % operators.length]
  const [paint, color] = PAINTS[Math.floor(n / operators.length)]
  const id = `00000000-0000-4000-a000-${String(n + 1).padStart(12, '0')}`
  return {
    ...source,
    id,
    name: `${paint}の${source.name}`,
    color,
    capsuleColor: color,
    createdAt: new Date(Date.parse('2026-12-28T00:00:00+09:00') - n * 60_000).toISOString(),
    items: source.items.map((item, i) => ({ ...item, id: `${id}-${i}` })),
  }
})
const fixedSets = [...seeded, ...extraSets]
/** 一覧の1ページの台数 */
const PAGE = 24
const newestFirst = (a: Pick<StoredSet, 'id' | 'createdAt'>, b: Pick<StoredSet, 'id' | 'createdAt'>) =>
  Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id)
const inOrder = (set: StoredSet) => [...set.items].sort((a, b) => Number(a.secret) - Number(b.secret))
/** 機械に付く小分類と、その大分類の番号 */
const labelsIn = (set: StoredSet) =>
  new Set(labelsOf(set).flatMap((id) => [id, LABELS.find((one) => one.id === id)!.parent!]))
/** 売り手がシークレットを出して、別のシークレットを求めている募集 */
const secretTrade = (seed.trades as StoredTrade[])[1]
/** 売り手の呼び名 */
const SELLER: Nickname = { first: 0, second: 0, number: 27 }
/** 売り手の公開用の番号と合言葉。売り手は、こちらの合言葉を入れ済み */
const SELLER_ID = '00000000-0000-4000-9000-000000000400'
const SELLER_CODE = 'KAERU234'
const MY_CODE = 'TANUK234'
const pick = (length: number) => Math.floor(Math.random() * length)

const initial = (): State => ({
  anonymous: true,
  sets: [],
  capsules: structuredClone(seed.capsules) as StoredCapsule[],
  purchases: [],
  trades: structuredClone(seed.trades) as StoredTrade[],
  makes: {},
  payouts: {},
  blocked: false,
  wants: [],
  friend: true,
  made: 0,
})

/** 設計図のいちばん大きい色（最初の色）を、inks のうち使っていない色の n 番目に替える */
function repaint(recipe: Recipe, inks: string[], n = 0): Recipe {
  const unused = inks.filter((ink) => recipe.paint.every((paint) => paint.ink !== ink))
  const ink = unused[n % unused.length] as Recipe['paint'][number]['ink']
  return { ...recipe, paint: recipe.paint.map((paint, i) => (i ? paint : { ...paint, ink })) }
}

const now = () => new Date().toISOString()
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const fail = (code: ApiError['code']): never => {
  throw new ApiError(code)
}
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const validLabel = (name: string, { color, capsuleColor, shape }: Look) =>
  [...name].length >= 1 &&
  [...name].length <= 20 &&
  [color, capsuleColor].every((paint) => /^#[0-9a-fA-F]{6}$/.test(paint)) &&
  SHAPES.includes(shape)

export function createApi(platform: Platform) {
  const stored = localStorage.getItem(KEY)
  let state: State = stored ? JSON.parse(stored) : initial()
  const save = () => localStorage.setItem(KEY, JSON.stringify(state))
  // 端末に残ったセットに無い項目を足す。払った枚数は1台目が0枚、ほかが1枚。カプセルは機械の色、形は box
  state.sets.forEach((set, i) => {
    set.paidCoins ??= i ? 1 : 0
    set.capsuleColor ??= set.color
    set.shape ??= 'box'
  })
  /** アプリを開いてから作り始め、まだ終わっていない回 */
  const running = new Set<string>()

  const allSets = () => [...fixedSets, ...state.sets]
  const findItem = (itemId: string) => {
    for (const set of allSets()) {
      const item = set.items.find(({ id }) => id === itemId)
      if (item) return { set, item }
    }
  }
  /** 募集の、出す品と欲しい品 */
  function tradeItems(trade: StoredTrade) {
    return [state.capsules.find((c) => c.id === trade.capsuleId)!.itemId, trade.wantItemId]
  }

  /** シークレット同士の交換を試せるように、募集が求めるシークレットを未開封のカプセルで1つ渡す */
  function gift() {
    if (state.gifted) return
    state.gifted = true
    state.capsules.push({
      id: '00000000-0000-4000-9000-000000000203',
      itemId: secretTrade.wantItemId,
      owner: 'me',
      pulled: false,
      freeOn: null,
      yen: 0,
      createdAt: now(),
      opened: false,
    })
  }

  // 端末に残った状態に項目が足りなければ、一度だけ直す。シークレットと定番の募集は消し、
  // 売り手を友だちにして、足りない品とシークレット同士の募集を入れる
  if (!state.wants) {
    state.wants = []
    state.friend = true
    state.trades = state.trades.filter((t) => {
      const [give, want] = tradeItems(t).map((id) => findItem(id)!.item.secret)
      return t.acceptedBy || give === want
    })
    const missing = (seed.capsules as StoredCapsule[]).filter((c) => !state.capsules.some(({ id }) => id === c.id))
    state.capsules.push(...structuredClone(missing))
    if (!state.trades.some((t) => t.id === secretTrade.id)) state.trades.push(structuredClone(secretTrade))
    if (!state.anonymous) gift()
    save()
  }

  const signedIn = () => {
    if (state.anonymous) fail('sign_in_required')
  }

  const rates = (set: StoredSet) => {
    const secrets = set.items.filter((item) => item.secret).length
    const normal = set.items.length - secrets
    return set.items.map((item) => ({ item, rate: item.secret ? 0.03 : (1 - 0.03 * secrets) / normal }))
  }

  const isOffered = (capsuleId: string) => state.trades.some((t) => t.capsuleId === capsuleId && !t.acceptedBy)

  function itemJson(itemId: string): Item {
    const { set, item } = findItem(itemId)!
    const held = state.capsules.filter((c) => c.itemId === itemId && c.owner === 'me' && c.opened)
    const mine = set.creator === 'me'
    return {
      id: item.id,
      machineId: set.id,
      machineName: set.name,
      name: !item.secret || held.length > 0 || mine ? item.name : null,
      recipe: item.recipe,
      words: mine ? item.words : null,
      secret: item.secret,
      rate: rates(set).find((one) => one.item.id === itemId)!.rate,
      owned: held.length,
      offered: held.filter((c) => isOffered(c.id)).length,
      wanted: state.wants.includes(itemId),
    }
  }

  function capsuleJson(capsule: StoredCapsule): Capsule {
    const { set } = findItem(capsule.itemId)!
    return { id: capsule.id, machineId: set.id, machineName: set.name, color: set.capsuleColor, createdAt: capsule.createdAt }
  }

  const coins = () =>
    sum(state.purchases.map((p) => p.coins)) -
    state.capsules.filter((c) => c.pulled && !c.freeOn).length -
    sum(state.sets.map((set) => set.paidCoins))

  const coinYenLeft = () =>
    Math.max(
      MONTHLY_LIMIT_YEN -
        COIN_YEN * sum(state.purchases.filter((p) => jstDate(p.at).slice(0, 7) === jstDate().slice(0, 7)).map((p) => p.coins)),
      0,
    )

  const free = () => freeState(state.capsules.filter((c) => c.pulled))

  const earnedYen = () =>
    sum(state.capsules.filter((c) => findItem(c.itemId)?.set.creator === 'me').map((c) => c.yen))
  const payableYen = () => earnedYen() - sum(Object.values(state.payouts))

  const nextSetCoins = () => (state.sets.length ? SET_COINS : 0)

  const getMe = (): Me => ({
    anonymous: state.anonymous,
    coins: coins(),
    ...free(),
    coinYenLeft: coinYenLeft(),
    nextSetCoins: nextSetCoins(),
    earnedYen: earnedYen(),
    payableYen: payableYen(),
  })

  const makesLeft = (setId: string) =>
    20 - Object.entries(state.makes).filter(([id, m]) => m.setId === setId && (m.done || running.has(id))).length

  /** 審査に出した物は、次に機械を読むときに承認する */
  function approve() {
    for (const set of state.sets) if (set.status === 'pending') set.status = 'live'
  }

  const blocked = (set: StoredSet) => state.blocked && set.creator === 'seller'
  const holds = (set: StoredSet) => state.capsules.some((c) => c.owner === 'me' && findItem(c.itemId)?.set === set)
  /** 見えるのは、自分の、並んでいてブロックしていない、カプセルを持つ機械 */
  const visible = (set: StoredSet) => set.creator === 'me' || (set.status === 'live' && !blocked(set)) || holds(set)

  function machineJson(set: StoredSet): Machine {
    const mine = set.creator === 'me'
    return {
      id: set.id,
      name: set.name,
      color: set.color,
      capsuleColor: set.capsuleColor,
      shape: set.shape,
      theme: state.sets.find((own) => own.id === set.id)?.theme ?? null,
      official: set.creator === 'official',
      mine,
      status: set.status,
      note: null,
      makesLeft: mine ? makesLeft(set.id) : null,
      items: inOrder(set).map((item) => itemJson(item.id)),
    }
  }

  function listMachines(label?: number, after?: Cursor): MachinePage {
    approve()
    const live = allSets()
      .filter((set) => set.status === 'live')
      .sort(newestFirst)
    // ブロックした人の機械は、カプセルを持つ物だけが残り、ラベルの絞り込みと台数には出ない
    const found = live.filter(
      (set) =>
        (label === undefined ? !blocked(set) || holds(set) : !blocked(set) && labelsIn(set).has(label)) &&
        (!after || newestFirst({ id: after.id, createdAt: after.at }, set) < 0),
    )
    const page = found.slice(0, PAGE)
    const last = page.at(-1)
    const machines = page.map((set) => {
      const { id, name, color, capsuleColor, shape } = set
      return { id, name, color, capsuleColor, shape, sample: inOrder(set)[0].recipe }
    })
    const next = found.length > PAGE ? { at: last!.createdAt, id: last!.id } : null
    if (after) return { machines, next }
    const seen = live.filter((set) => !blocked(set))
    const attached = seen.map(labelsIn)
    const labels = LABELS.map(({ id, parent, name }) => ({
      id,
      parent,
      name,
      machines: attached.filter((ids) => ids.has(id)).length,
    })).filter(({ machines }) => machines)
    return { machines, next, total: seen.length, labels }
  }

  function getMachine(id: string): Machine | null {
    approve()
    const set = allSets().find((set) => set.id === id)
    return set && visible(set) ? machineJson(set) : null
  }

  function myMachines(): Machine[] {
    approve()
    const sets = allSets().sort(newestFirst)
    const live = sets.filter((set) => set.status === 'live' && !blocked(set))
    // 自分の機械、カプセルか「ほしい」品がある機械、新しい24台、いちばん新しい運営の1台
    const mine = new Set([
      ...live.slice(0, PAGE),
      ...live.filter((set) => set.creator === 'official').slice(0, 1),
      ...sets.filter(
        (set) => set.creator === 'me' || holds(set) || set.items.some((item) => state.wants.includes(item.id)),
      ),
    ])
    return sets.filter((set) => mine.has(set) && visible(set)).map(machineJson)
  }

  function roll(id: string, machineId: string, pay: 'free' | 'coin'): Capsule {
    if (pay === 'coin') signedIn()
    const done = state.capsules.find((c) => c.id === id)
    if (done) return capsuleJson(done)
    const set = allSets().find((s) => s.id === machineId && s.status === 'live') ?? fail('machine_unavailable')
    if (pay === 'free') {
      if (!free().freeRolls) fail('free_roll_used')
    } else if (coins() < 1) fail('not_enough_coins')
    let dice = Math.random()
    const drawn = rates(set).find((one) => (dice -= one.rate) < 0) ?? rates(set).at(-1)!
    const capsule: StoredCapsule = {
      id,
      itemId: drawn.item.id,
      owner: 'me',
      pulled: true,
      freeOn: pay === 'free' ? jstDate() : null,
      yen: pay === 'coin' && set.creator !== 'official' ? CREATOR_YEN : 0,
      createdAt: now(),
      opened: false,
    }
    state.capsules = [...state.capsules, capsule]
    return capsuleJson(capsule)
  }

  const listCapsules = () =>
    state.capsules
      .filter((c) => c.owner === 'me' && !c.opened)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .map(capsuleJson)

  function openCapsule(id: string) {
    const capsule = state.capsules.find((c) => c.id === id && c.owner === 'me') ?? fail('not_owned')
    capsule.opened = true
    return itemJson(capsule.itemId)
  }

  /** 直せるのは、自分の作りかけと戻された物で、まだ誰も回していないセット */
  function editable(machineId: string | undefined) {
    const set = state.sets.find((s) => s.id === machineId && (s.status === 'draft' || s.status === 'returned'))
    if (!set || state.capsules.some((c) => set.items.some((item) => item.id === c.itemId))) return fail('invalid_set')
    return set
  }

  function startSet(id: string, name: string, { color, capsuleColor, shape }: Look) {
    signedIn()
    if (state.sets.some((s) => s.id === id)) return
    const look = { color, capsuleColor, shape }
    if (fixedSets.some((s) => s.id === id) || !validLabel(name, look)) fail('invalid_set')
    const paidCoins = nextSetCoins()
    if (paidCoins && coins() < paidCoins) fail('not_enough_coins')
    state.sets.push({ id, creator: 'me', name, ...look, status: 'draft', createdAt: now(), items: [], paidCoins })
  }

  /** AI が無いので、題材はテーマに番号を付けた物。おまかせは定番6個とシークレット1個 */
  async function planSet(
    id: string,
    machineId: string,
    theme: string,
    standard?: number,
    secret?: number,
  ): Promise<Slot[]> {
    await sleep(200 + Math.random() * 200)
    signedIn()
    const saved = state.sets.find((s) => s.id === machineId)?.slots
    if (saved) return structuredClone(saved)
    const set = editable(machineId)
    const length = [...theme].length
    const within = (count: number | undefined, min: number, max: number) =>
      count === undefined || (Number.isInteger(count) && count >= min && count <= max)
    if (set.items.length || length < 1 || length > 60 || !within(standard, 5, 8) || !within(secret, 0, 2))
      fail('invalid_set')
    if (Object.entries(state.makes).some(([id, m]) => m.setId === set.id && running.has(id))) fail('make_running')
    if (makesLeft(set.id) < SET_MAKES) fail('make_limit')
    state.makes[id] = { setId: set.id, done: false }
    running.add(id)
    save()
    try {
      await sleep(2000)
      // 待つ間に退会した
      if (!state.makes[id]) fail('make_failed')
      const target = editable(machineId)
      const normal = standard ?? 6
      target.theme = theme
      target.slots = Array.from({ length: normal + (secret ?? 1) }, (_, i) => ({
        words: `${[...theme].slice(0, 50).join('')}の品${i + 1}`,
        secret: i >= normal,
      }))
      delete state.makes[id]
      save()
      return structuredClone(target.slots)
    } finally {
      running.delete(id)
    }
  }

  async function makeItem(
    id: string,
    machineId: string,
    words: string,
    itemId?: string,
    secret = false,
  ): Promise<Item> {
    await sleep(200 + Math.random() * 200)
    signedIn()
    const old = state.makes[id]
    if (old?.done) return old.itemId && findItem(old.itemId) ? structuredClone(itemJson(old.itemId)) : fail('invalid_set')
    if (running.has(id)) fail('make_running')
    const set = editable(machineId)
    const length = [...words].length
    if (length < 1 || length > 60 || (itemId && !set.items.some((item) => item.id === itemId))) fail('invalid_set')
    if (makesLeft(set.id) < 1) fail('make_limit')
    state.makes[id] = { setId: set.id, done: false }
    running.add(id)
    save()
    try {
      await sleep(4000)
      // 待つ間に退会した
      const make = state.makes[id] ?? fail('make_failed')
      const target = editable(machineId)
      let item = target.items.find((one) => one.id === itemId)
      if (itemId) {
        // AI が無いので、直すと、いちばん大きい色だけが、見分けやすい色に替わる
        item ??= fail('make_unusable')
        item.recipe = repaint(item.recipe, ['lemon', 'violet', 'leaf'])
      } else {
        const n = state.made++
        const design = seed.designs[n % seed.designs.length] as unknown as { recipe: Recipe }
        const made = { name: `見本の品${n + 1}`, words, recipe: repaint(design.recipe, seed.colors, n) }
        target.items.push((item = { id: platform.newId(), secret, ...made }))
      }
      Object.assign(make, { done: true, itemId: item!.id })
      save()
      return structuredClone(itemJson(item!.id))
    } finally {
      running.delete(id)
    }
  }

  function saveSet(machineId: string, draft: SetDraft) {
    signedIn()
    const set = editable(machineId)
    const ids = draft.items.map((item) => item.id)
    if (
      !validLabel(draft.name, draft) ||
      new Set(ids).size !== ids.length ||
      draft.items.some(
        (entry) => ![...entry.name].length || [...entry.name].length > 20 || !set.items.some((i) => i.id === entry.id),
      )
    )
      fail('invalid_set')
    set.name = draft.name
    set.color = draft.color
    set.capsuleColor = draft.capsuleColor
    set.shape = draft.shape
    set.items = [
      ...draft.items.map(({ id, name, secret }) => ({ ...set.items.find((i) => i.id === id)!, name, secret })),
      ...set.items.filter((item) => !ids.includes(item.id)),
    ]
  }

  function removeItem(itemId: string) {
    signedIn()
    const set = editable(findItem(itemId)?.set.id)
    set.items = set.items.filter((item) => item.id !== itemId)
    state.trades = state.trades.filter((t) => t.wantItemId !== itemId)
  }

  function submitSet(machineId: string) {
    signedIn()
    const set = editable(machineId)
    const normal = set.items.filter((item) => !item.secret).length
    const making = Object.entries(state.makes).some(([id, m]) => m.setId === set.id && running.has(id))
    if (making || normal < 4 || normal > 8 || set.items.length - normal > 2) fail('invalid_set')
    set.status = 'pending'
  }

  /** 通報とブロックができるのは、並んだことのある他人の機械 */
  function otherMachine(machineId: string) {
    if (!allSets().some((s) => s.id === machineId && s.creator === 'seller')) fail('machine_unavailable')
  }

  const involvesSeller = (itemIds: string[]) => itemIds.some((id) => findItem(id)!.set.creator === 'seller')
  const tradable = (itemId: string) => findItem(itemId)?.set.status === 'live'
  const spare = (itemId: string) =>
    state.capsules
      .filter((c) => c.owner === 'me' && c.itemId === itemId && c.opened && !isOffered(c.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]

  function reportMachine(id: string) {
    otherMachine(id)
  }

  /** 売り手をブロックする。友だちではなくなり、自分が出した、売り手の機械の品を含む募集は消える */
  function blockSeller() {
    state.blocked = true
    state.friend = false
    state.trades = state.trades.filter((t) => t.by !== 'me' || t.acceptedBy || !involvesSeller(tradeItems(t)))
  }

  function blockCreator(id: string) {
    otherMachine(id)
    blockSeller()
  }

  function myProfile(): Profile {
    signedIn()
    for (;;) {
      state.nickname ??= { first: pick(NICKNAME_FIRST.length), second: pick(NICKNAME_SECOND.length), number: 10 + pick(90) }
      if (JSON.stringify(state.nickname) !== JSON.stringify(SELLER)) return { nickname: state.nickname, code: MY_CODE }
      delete state.nickname
    }
  }

  function setNickname(first: number, second: number): Profile {
    const { nickname } = myProfile()
    if (!NICKNAME_FIRST[first] || !NICKNAME_SECOND[second]) fail('unexpected')
    if (nickname.first !== first || nickname.second !== second) {
      let number = 10 + pick(90)
      if (first === SELLER.first && second === SELLER.second && number === SELLER.number) number++
      state.nickname = { first, second, number }
    }
    return myProfile()
  }

  function addFriend(code: string) {
    signedIn()
    if (code.toUpperCase() !== SELLER_CODE || state.blocked) fail('code_unavailable')
    state.friend = true
    return { friend: true }
  }

  const listFriends = (): Friend[] =>
    !state.anonymous && state.friend ? [{ id: SELLER_ID, nickname: SELLER, friend: true }] : []

  function friendShelf(id: string): FriendShelf {
    signedIn()
    if (id !== SELLER_ID || !state.friend) fail('friend_unavailable')
    const held = new Set(state.capsules.filter((c) => c.owner === 'seller' && c.opened).map((c) => c.itemId))
    const machines = allSets()
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id))
      .map((set) => ({
        id: set.id,
        name: set.name,
        items: [...set.items]
          .sort((a, b) => Number(a.secret) - Number(b.secret))
          .filter((item) => held.has(item.id) && tradable(item.id))
          .map((item) => itemJson(item.id)),
      }))
      .filter(({ items }) => items.length)
    return { id: SELLER_ID, nickname: SELLER, machines }
  }

  function removeFriend(id: string) {
    signedIn()
    if (id === SELLER_ID) state.friend = false
  }

  function blockFriend(id: string) {
    signedIn()
    if (id !== SELLER_ID) fail('friend_unavailable')
    blockSeller()
  }

  function setWant(itemId: string, wanted: boolean) {
    if (!findItem(itemId)) fail('unexpected')
    state.wants = state.wants.filter((id) => id !== itemId)
    if (wanted) state.wants.push(itemId)
  }

  /** ほかの人の募集の順位。応じられる、出る品がほしい物、渡す品を2個以上持っている */
  function rank(trade: StoredTrade) {
    if (trade.by === 'me') return 0
    const [give, want] = tradeItems(trade)
    return 4 * Number(!!spare(want)) + 2 * Number(state.wants.includes(give)) + Number(itemJson(want).owned > 1)
  }

  const listTrades = (): Trade[] =>
    state.trades
      .filter((t) => {
        if (t.by === 'me') return !t.acceptedBy || !t.seen
        const items = tradeItems(t)
        return !t.acceptedBy && items.every(tradable) && !state.blocked
      })
      .sort((a, b) => rank(b) - rank(a) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .map((t) => {
        const [give, want] = tradeItems(t)
        const mine = t.by === 'me'
        return {
          id: t.id,
          mine,
          give: itemJson(give),
          want: itemJson(want),
          done: mine && !!t.acceptedBy,
          canAccept: !mine && !!spare(want),
          nickname: mine ? null : SELLER,
        }
      })

  function offerTrade(id: string, giveItemId: string, wantItemId: string) {
    signedIn()
    const old = state.trades.find((t) => t.id === id)
    if (old) return old.by === 'me' ? undefined : fail('trade_unavailable')
    const capsule = spare(giveItemId) ?? fail('not_owned')
    if (
      giveItemId === wantItemId ||
      !tradable(giveItemId) ||
      !tradable(wantItemId) ||
      findItem(giveItemId)!.item.secret !== findItem(wantItemId)!.item.secret ||
      (state.blocked && involvesSeller([giveItemId, wantItemId]))
    )
      fail('trade_unavailable')
    state.trades.push({ id, by: 'me', capsuleId: capsule.id, wantItemId, createdAt: now(), acceptedBy: null, seen: false })
  }

  /** 受け取った品を返す */
  function acceptTrade(id: string): Item {
    signedIn()
    const done = state.trades.find((t) => t.id === id && t.acceptedBy === 'me')
    if (done) return itemJson(tradeItems(done)[0])
    const trade = state.trades.find((t) => t.id === id && !t.acceptedBy && t.by !== 'me') ?? fail('trade_unavailable')
    if (state.blocked || !tradeItems(trade).every(tradable)) fail('trade_unavailable')
    const capsule = spare(trade.wantItemId) ?? fail('not_owned')
    state.capsules.find((c) => c.id === trade.capsuleId)!.owner = 'me'
    capsule.owner = trade.by
    trade.acceptedBy = 'me'
    return itemJson(tradeItems(trade)[0])
  }

  function cancelTrade(id: string) {
    signedIn()
    state.trades = state.trades.filter((t) => !(t.id === id && t.by === 'me' && !t.acceptedBy))
    if (state.trades.some((t) => t.id === id)) fail('trade_unavailable')
  }

  function seeTrade(id: string) {
    signedIn()
    const trade = state.trades.find((t) => t.id === id && t.by === 'me' && t.acceptedBy) ?? fail('trade_unavailable')
    trade.seen = true
  }

  function requestPayout(id: string, email: string) {
    signedIn()
    if (id in state.payouts) return state.payouts[id]
    const amount = payableYen()
    if (amount < PAYOUT_MIN_YEN) fail('payout_too_small')
    if (!/^.+@.+$/.test(email)) fail('unexpected')
    state.payouts[id] = amount
    return amount
  }

  let forget = () => {}
  function onNewUser(listener: () => void) {
    forget = listener
  }

  /** 返事を少し待たせて、済んだ結果を残す。どの失敗も ApiError で投げる */
  const reply =
    <Args extends unknown[], Result>(run: (...args: Args) => Result) =>
    async (...args: Args): Promise<Result> => {
      await sleep(200 + Math.random() * 200)
      try {
        const result = run(...args)
        save()
        return structuredClone(result)
      } catch (error) {
        throw error instanceof ApiError ? error : new ApiError('unexpected', { cause: error })
      }
    }

  /** 残高と上限を確かめた後、端末の確認で「やめる」を選ぶと purchase_cancelled */
  async function buyCoins(count: 1 | 10) {
    await reply(() => {
      signedIn()
      if (coinYenLeft() < count * COIN_YEN) fail('monthly_limit')
    })()
    await platform.purchase(`com.yjn279.kurupon.coin${count}`, platform.newId())
    state.purchases.push({ coins: count, at: now() })
    save()
  }

  return {
    onNewUser,
    startSession: reply(() => {}),
    signInWithApple: reply(() => {
      state.anonymous = false
      gift()
      return { leftBehind: 0 }
    }),
    deleteAccount: reply(() => {
      forget()
      const next = initial()
      // 成立した交換で相手に渡った物は戻らない
      const open = state.trades.filter((t) => t.by === 'seller' && !t.acceptedBy)
      state = { ...next, trades: open }
    }),
    getMe: reply(getMe),
    listMachines: reply(listMachines),
    getMachine: reply(getMachine),
    myMachines: reply(myMachines),
    roll: reply(roll),
    listCapsules: reply(listCapsules),
    openCapsule: reply(openCapsule),
    buyCoins,
    claimCoins: reply(() => {}),
    watchPurchases: (_onCredited: () => void, _onError: (error: ApiError) => void) => () => {},
    startSet: reply(startSet),
    planSet,
    makeItem,
    saveSet: reply(saveSet),
    removeItem: reply(removeItem),
    submitSet: reply(submitSet),
    reportMachine: reply(reportMachine),
    blockCreator: reply(blockCreator),
    myProfile: reply(myProfile),
    setNickname: reply(setNickname),
    addFriend: reply(addFriend),
    listFriends: reply(listFriends),
    friendShelf: reply(friendShelf),
    removeFriend: reply(removeFriend),
    blockFriend: reply(blockFriend),
    setWant: reply(setWant),
    listTrades: reply(listTrades),
    offerTrade: reply(offerTrade),
    acceptTrade: reply(acceptTrade),
    cancelTrade: reply(cancelTrade),
    seeTrade: reply(seeTrade),
    requestPayout: reply(requestPayout),
  } satisfies ReturnType<typeof import('../api.ts').createApi>
}
