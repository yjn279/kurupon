// 画面が呼ぶ関数。端末の機能（Apple でサインイン、App Store）は platform が持つ
import { ApiError, serverError } from './errors.ts'
import { COIN_YEN, type Capsule, type Cursor, type Friend, type FriendShelf, type Item, type Look, type Machine, type MachinePage, type Me, type Profile, type SetDraft, type Slot, type Trade } from './model.ts'

/** App Store の取引。finish するまで、次の起動でも届く */
export type Transaction = { jws: string; finish: () => Promise<void> }

/** Apple の確認の結果。identityToken には、渡した nonce がそのまま入る */
type AppleCredential = { identityToken: string; authorizationCode: string }

export type Platform = {
  /** 送り直しても同じ物と分かる番号（UUID）を作る */
  newId: () => string
  apple: (nonce?: string) => Promise<AppleCredential>
  product: (productId: string) => Promise<{ price?: number | null; currency: string } | undefined>
  /** 支払いの画面を出し、済んだ取引を返す。purchase_cancelled、purchase_pending */
  purchase: (productId: string, appAccountToken: string) => Promise<Transaction>
  /** 完了していない取引 */
  unfinished: () => Promise<Transaction[]>
  /** purchase の呼び出しの外で届く取引（後から承認された物） */
  onPurchase: (listener: (transaction: Transaction) => void) => () => void
}

/** サーバーに、送ったトークンの利用者がいない */
class SessionLost extends ApiError {
  readonly token: string | null

  constructor(token: string | null) {
    super('session_lost')
    this.token = token
  }
}

const toApiError = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError('unexpected', { cause: error })

/** トークンの保存先。アプリの中だけの localStorage で、アプリを消すと消える */
const TOKEN = 'token'

/** 返事を待つ長さ（ミリ秒）。過ぎたら、届かなかった（network）にする */
const TIMEOUT = 20_000
/** 言葉やテーマから作る依頼。サーバーは AI を待って50秒まで使う */
const MAKE_TIMEOUT = 60_000

export function createApi(platform: Platform) {
  const server = process.env.EXPO_PUBLIC_SERVER_URL!

  /** サーバーへの依頼。トークンはヘッダーだけで送る */
  async function post<Result = void>(path: string, body: object = {}): Promise<Result> {
    const token = localStorage.getItem(TOKEN)
    let response: Response
    let answer: string
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), path.startsWith('/make/') ? MAKE_TIMEOUT : TIMEOUT)
    try {
      response = await fetch(server + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body),
        signal: abort.signal,
      })
      answer = await response.text()
    } catch (cause) {
      throw new ApiError('network', { cause })
    } finally {
      clearTimeout(timer)
    }
    if (response.ok) return JSON.parse(answer) as Result
    // サーバーの失敗（500）などの返事は JSON でなく、読めなければ unexpected になる
    const { error } = JSON.parse(answer)
    if (response.status === 401 && error === 'session_lost') throw new SessionLost(token)
    throw serverError(error, `${response.status} ${answer}`)
  }

  const rpc = <Result = void>(fn: string, args?: object) => post<Result>(`/rpc/${fn}`, args)

  let forget = () => {}
  /** 利用者を作り直す前に呼ぶ。前の利用者の物を端末から捨てる */
  function onNewUser(listener: () => void) {
    forget = listener
  }

  let starting: Promise<void> | undefined
  /** 保存しているトークンは、新しい匿名の利用者の物に置き換わる。始めている間に呼んでも、作る利用者は1人 */
  function signInAnonymously() {
    return (starting ??= (async () => {
      // 失敗しても残らないように、先に捨てる
      forget()
      const { token } = await post<{ token: string }>('/auth/anonymous')
      localStorage.setItem(TOKEN, token)
    })().finally(() => {
      starting = undefined
    }))
  }

  let lost = (_restarted: Promise<void>) => {}
  /** 起動、サインイン、退会の確かめのほかで、利用者がサーバーにいないと分かった。restarted は始め直しの結果 */
  function onSessionLost(listener: typeof lost) {
    lost = listener
  }

  /** どの失敗も ApiError で投げる。失敗した依頼は、新しい利用者では送り直さない */
  const guard =
    <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) =>
    (...args: Args) =>
      run(...args).catch((error: unknown): never => {
        if (error instanceof SessionLost && !starting && localStorage.getItem(TOKEN) === error.token)
          lost(signInAnonymously())
        throw toApiError(error)
      })

  /**
   * 保存しているトークンの利用者を返す。トークンが無いか、サーバーに利用者がいなければ、新しい匿名の利用者で始めて
   * undefined。確かめられないときは、トークンを残して投げる
   */
  async function session(): Promise<Me | undefined> {
    const token = localStorage.getItem(TOKEN)
    if (token) {
      try {
        return await rpc<Me>('my_state')
      } catch (error) {
        // 返事を待つ間に別のトークンに替わっていれば、それは捨てない
        if (!(error instanceof SessionLost) || localStorage.getItem(TOKEN) !== error.token) throw error
      }
    }
    await signInAnonymously()
  }

  async function startSession() {
    await session()
  }

  async function signInWithApple() {
    // 引き継ぎの返事が届かないと、端末に消えた匿名の利用者のトークンが残る
    await session()
    const { nonce } = await post<{ nonce: string }>('/auth/nonce')
    const { identityToken } = await platform.apple(nonce)
    // 引き継いだ時は、口座の利用者のトークンが返る。ほかは今のトークンのまま
    const { token, leftBehind } = await post<{ token: string; leftBehind: number }>('/auth/apple', { identityToken })
    localStorage.setItem(TOKEN, token)
    return { leftBehind }
  }

  async function deleteAccount() {
    const me = await session()
    // 返事が届かなかった退会は、もう一度呼ぶと、ここで終わる
    if (!me) return
    await post(
      '/account/delete',
      me.anonymous ? {} : { authorizationCode: (await platform.apple()).authorizationCode },
    )
    await signInAnonymously()
  }

  const crediting = new Map<string, Promise<void>>()

  /**
   * 取引を残高に入れてから完了にする。同じ取引を同時に扱わない。
   * サーバーが断った物のほかは、支払いは済んでいて確認だけが残る purchase_unconfirmed
   */
  function credit(transaction: Transaction) {
    let running = crediting.get(transaction.jws)
    if (!running) {
      running = post('/purchases/confirm', { transaction: transaction.jws })
        .then(transaction.finish)
        .catch((cause) => {
          const error = toApiError(cause)
          throw error.code === 'purchase_invalid' ? error : new ApiError('purchase_unconfirmed', { cause })
        })
        .finally(() => crediting.delete(transaction.jws))
      crediting.set(transaction.jws, running)
    }
    return running
  }

  async function buyCoins(coins: 1 | 10) {
    const productId = `com.yjn279.kurupon.coin${coins}`
    const product = await platform.product(productId)
    // 画面に出す値段と違う額は払わせない
    if (product?.currency !== 'JPY' || product.price !== coins * COIN_YEN) throw new ApiError('store_unavailable')
    const id = await rpc<string>('start_purchase', { coins })
    let transaction: Transaction
    try {
      transaction = await platform.purchase(productId, id)
    } catch (error) {
      // ほかの失敗は支払いが済んでいることがあるので、購入の行を残す
      if (error instanceof ApiError && error.code === 'purchase_cancelled') await rpc('cancel_purchase', { id })
      throw error
    }
    await credit(transaction)
  }

  /** 支払いが済んで、まだ残高に入っていない取引を届け直す */
  async function claimCoins() {
    await Promise.all((await platform.unfinished()).map(credit))
  }

  function watchPurchases(onCredited: () => void, onError: (error: ApiError) => void) {
    let watching = true
    const fail = (error: unknown) => {
      if (watching) onError(toApiError(error))
    }
    const take = (transaction: Transaction) =>
      void credit(transaction).then(() => {
        if (watching) onCredited()
      }, fail)
    const stop = platform.onPurchase(take)
    platform.unfinished().then((transactions) => transactions.forEach(take), fail)
    return () => {
      watching = false
      stop()
    }
  }

  return {
    onNewUser,
    onSessionLost,
    startSession: guard(startSession),
    signInWithApple: guard(signInWithApple),
    deleteAccount: guard(deleteAccount),
    getMe: guard(() => rpc<Me>('my_state')),
    listMachines: guard((label?: number, after?: Cursor) => rpc<MachinePage>('list_machines', { label, after })),
    getMachine: guard((id: string) => rpc<Machine | null>('get_machine', { machine_id: id })),
    myMachines: guard(() => rpc<Machine[]>('my_machines')),
    roll: guard((id: string, machineId: string, pay: 'free' | 'coin') =>
      rpc<Capsule>('roll', { id, machine_id: machineId, pay }),
    ),
    listCapsules: guard(() => rpc<Capsule[]>('list_capsules')),
    openCapsule: guard((id: string) => rpc<Item>('open_capsule', { capsule_id: id })),
    buyCoins: guard(buyCoins),
    claimCoins: guard(claimCoins),
    watchPurchases,
    startSet: guard((id: string, name: string, { color, capsuleColor, shape }: Look) =>
      rpc('start_set', { id, name, color, capsule_color: capsuleColor, shape }),
    ),
    planSet: guard((id: string, machineId: string, theme: string, standard?: number, secret?: number) =>
      post<Slot[]>('/make/plan', { id, machineId, theme, standard, secret }),
    ),
    /** photo は base64 の JPEG。添えない時は省く */
    makeItem: guard((id: string, machineId: string, words: string, itemId?: string, secret?: boolean, photo?: string) =>
      post<Item>('/make/item', { id, machineId, words, itemId, secret, photo }),
    ),
    saveSet: guard((machineId: string, draft: SetDraft) => rpc('save_set', { machine_id: machineId, draft })),
    removeItem: guard((itemId: string) => rpc('remove_item', { item_id: itemId })),
    submitSet: guard((machineId: string) => rpc('submit_set', { machine_id: machineId })),
    reportMachine: guard((id: string) => rpc('report_machine', { machine_id: id })),
    blockCreator: guard((id: string) => rpc('block_creator', { machine_id: id })),
    myProfile: guard(() => rpc<Profile>('my_profile')),
    setNickname: guard((first: number, second: number) => rpc<Profile>('set_nickname', { first, second })),
    addFriend: guard((code: string) => rpc<{ friend: boolean }>('add_friend', { code })),
    listFriends: guard(() => rpc<Friend[]>('list_friends')),
    friendShelf: guard((id: string) => rpc<FriendShelf>('friend_shelf', { id })),
    removeFriend: guard((id: string) => rpc('remove_friend', { id })),
    blockFriend: guard((id: string) => rpc('block_friend', { id })),
    setWant: guard((itemId: string, wanted: boolean) => rpc('set_want', { item_id: itemId, wanted })),
    listTrades: guard(() => rpc<Trade[]>('list_trades')),
    offerTrade: guard((id: string, giveItemId: string, wantItemId: string) =>
      rpc('offer_trade', { id, give_item_id: giveItemId, want_item_id: wantItemId }),
    ),
    /** giveItemId と wantItemId は、一覧で見た募集の品。募集がその品でなくなっていれば trade_unavailable */
    acceptTrade: guard((id: string, giveItemId: string, wantItemId: string) =>
      rpc<Item>('accept_trade', { id, give_item_id: giveItemId, want_item_id: wantItemId }),
    ),
    cancelTrade: guard((id: string) => rpc('cancel_trade', { id })),
    seeTrade: guard((id: string) => rpc('see_trade', { id })),
    requestPayout: guard((id: string, email: string) => rpc<number>('request_payout', { id, email })),
  }
}
