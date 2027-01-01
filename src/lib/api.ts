// 画面が呼ぶ関数。端末の機能（Apple でサインイン、App Store）は platform が持つ
import {
  createClient,
  FunctionsFetchError,
  FunctionsHttpError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
  type SupabaseClient,
} from '@supabase/supabase-js'
import { ApiError, serverError } from './errors.ts'
import { COIN_YEN, type Capsule, type Cursor, type Friend, type FriendShelf, type Item, type Look, type Machine, type MachinePage, type Me, type Profile, type SetDraft, type Slot, type Trade } from './model.ts'

/** App Store の取引。finish するまで、次の起動でも届く */
export type Transaction = { jws: string; finish: () => Promise<void> }

/** Apple の確認の結果 */
type AppleAccount = {
  authorizationCode: string
  /** 今の匿名の利用者を本登録にする。この Apple の口座が使用中なら false */
  link: (client: SupabaseClient) => Promise<boolean>
  /** この Apple の口座の利用者としてログインする */
  signIn: (client: SupabaseClient) => Promise<void>
}

export type Platform = {
  /** 送り直しても同じ物と分かる番号（UUID）を作る */
  newId: () => string
  apple: () => Promise<AppleAccount>
  product: (productId: string) => Promise<{ price?: number | null; currency: string } | undefined>
  /** 支払いの画面を出し、済んだ取引を返す。purchase_cancelled、purchase_pending */
  purchase: (productId: string, appAccountToken: string) => Promise<Transaction>
  /** 完了していない取引 */
  unfinished: () => Promise<Transaction[]>
  /** purchase の呼び出しの外で届く取引（後から承認された物） */
  onPurchase: (listener: (transaction: Transaction) => void) => () => void
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  // 認証の部品は、サーバーが 502 などを返した失敗も同じ型にする。届かなかった物だけ status が 0
  const offline = (isAuthRetryableFetchError(error) && !error.status) || error instanceof FunctionsFetchError
  return new ApiError(offline ? 'network' : 'unexpected', { cause: error })
}

/** どの失敗も ApiError で投げる */
const guard =
  <Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>) =>
  (...args: Args) =>
    run(...args).catch((error: unknown): never => {
      throw toApiError(error)
    })

export function createApi(platform: Platform) {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL!
  const key = process.env.EXPO_PUBLIC_SUPABASE_KEY!
  const client = createClient(url, key, { auth: { storage: localStorage, detectSessionInUrl: false } })

  async function rpc<Result = void>(fn: string, args?: object, as: SupabaseClient = client): Promise<Result> {
    const { data, error, status } = await as.rpc(fn, args)
    // status 0 は、サーバーに届かなかった
    if (error) throw status === 0 ? new ApiError('network', { cause: error }) : serverError(error.message, error)
    return data as Result
  }

  async function invoke<Result = void>(name: string, body: object): Promise<Result> {
    const { data, error } = await client.functions.invoke(name, { body })
    if (error instanceof FunctionsHttpError) {
      const answer = await error.context.json().catch(() => null)
      throw serverError(answer?.error, error)
    }
    if (error) throw error
    return data as Result
  }

  let forget = () => {}
  /** 利用者を作り直す前に呼ぶ。前の利用者の物を端末から捨てる */
  function onNewUser(listener: () => void) {
    forget = listener
  }

  async function session() {
    const { data, error } = await client.auth.getSession()
    if (error) throw error
    return data.session
  }

  /** 保存しているログインは、新しい匿名の利用者に置き換わる */
  async function signInAnonymously() {
    // ログインに失敗しても残らないように、先に捨てる
    forget()
    const { error } = await client.auth.signInAnonymously()
    if (error) throw error
  }

  /**
   * 保存しているログインが使えるかをサーバーに確かめる。ログインが無いか、利用者が消えていれば、
   * 新しい匿名の利用者で始めて true。確かめられないときは、ログインを残して投げる
   */
  async function replaceLostSession() {
    const { error } = await client.auth.getUser()
    if (!error) return false
    // 期限が切れた後に利用者が消えていると、ログインの更新が refresh_token_not_found で断られる
    const lost = error.code === 'user_not_found' || error.code === 'refresh_token_not_found'
    if (!lost && !isAuthSessionMissingError(error)) throw error
    await signInAnonymously()
    return true
  }

  async function startSession() {
    await replaceLostSession()
  }

  async function signInWithApple() {
    const apple = await platform.apple()
    // 引き継ぎの直後に通信が切れると、端末に消えた匿名の利用者のログインが残る
    await replaceLostSession()
    const anonymous = (await session())!
    if (await apple.link(client)) {
      // ログインの中身を本登録に置き換える
      const { error } = await client.auth.refreshSession()
      if (error) throw error
      return { leftBehind: 0 }
    }
    // 引き継ぎが済むまで匿名のログインを残し、失敗してもやり直せるようにする
    const other = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: 'kurupon-adopt' },
    })
    await apple.signIn(other)
    const claims = anonymous.access_token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
    const leftBehind = await rpc<number>('adopt_anonymous', { session_id: JSON.parse(atob(claims)).session_id }, other)
    const { data, error: unreadable } = await other.auth.getSession()
    if (unreadable) throw unreadable
    const { error } = await client.auth.setSession(data.session!)
    if (error) throw error
    return { leftBehind }
  }

  async function deleteAccount() {
    // 返事が届かなかった退会は、もう一度呼ぶと、ここで終わる
    if (await replaceLostSession()) return
    const anonymous = (await session())!.user.is_anonymous
    await invoke('delete-account', anonymous ? {} : { authorizationCode: (await platform.apple()).authorizationCode })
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
      running = invoke('confirm-purchase', { transaction: transaction.jws })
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
      invoke<Slot[]>('plan-set', { id, machineId, theme, standard, secret }),
    ),
    makeItem: guard((id: string, machineId: string, words: string, itemId?: string, secret?: boolean) =>
      invoke<Item>('make-item', { id, machineId, words, itemId, secret }),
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
    acceptTrade: guard((id: string) => rpc<Item>('accept_trade', { id })),
    cancelTrade: guard((id: string) => rpc('cancel_trade', { id })),
    seeTrade: guard((id: string) => rpc('see_trade', { id })),
    requestPayout: guard((id: string, email: string) => rpc<number>('request_payout', { id, email })),
  }
}
