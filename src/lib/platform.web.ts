// Apple と App Store の代役。確認用の Web 版と、iPhone の通しの試験（platform.standin.ts）が使う。
// identity token と取引は、手元の起動（npm run server）の代役が署名する
import type { Platform, Transaction } from './api.ts'
import { ApiError } from './errors.ts'
import { COIN_YEN } from './model.ts'

const store = (path: string, body: object) =>
  fetch(process.env.EXPO_PUBLIC_SERVER_URL + path, { method: 'POST', body: JSON.stringify(body) })

// App Store と同じく、完了していない取引は端末に残る
const unfinished = (): string[] => JSON.parse(localStorage.getItem('web-unfinished') ?? '[]')
const keep = (transactions: string[]) => localStorage.setItem('web-unfinished', JSON.stringify(transactions))

const toTransaction = (jws: string): Transaction => ({
  jws,
  finish: async () => keep(unfinished().filter((other) => other !== jws)),
})

/** newId は、端末の番号の作り方 */
export const standin = (newId: () => string): Platform => ({
  newId,
  /** web-apple-id が同じなら同じ口座。代役では、Apple の利用者番号（sub）を認可コードにも使う */
  async apple(nonce) {
    const id = localStorage.getItem('web-apple-id') ?? newId()
    localStorage.setItem('web-apple-id', id)
    const sub = `web-apple-sub:${id}`
    const response = await store('/identity', { sub, nonce })
    if (!response.ok) throw new Error(`代役の identity token: ${response.status}`)
    const { identityToken } = await response.json()
    return { identityToken, authorizationCode: sub }
  },
  async product(productId) {
    return { price: Number(productId.replace('com.yjn279.kurupon.coin', '')) * COIN_YEN, currency: 'JPY' }
  },
  async purchase(productId, appAccountToken) {
    const outcome = localStorage.getItem('web-store')
    if (outcome === 'cancel') throw new ApiError('purchase_cancelled')
    if (outcome === 'pending') throw new ApiError('purchase_pending')
    const response = await store('/transaction', { productId, appAccountToken }).catch((cause) => {
      throw new ApiError('store_unavailable', { cause })
    })
    if (!response.ok) throw new ApiError('store_unavailable', { cause: await response.text() })
    const { transaction } = await response.json()
    keep([...unfinished(), transaction])
    return toTransaction(transaction)
  },
  async unfinished() {
    return unfinished().map(toTransaction)
  },
  onPurchase: () => () => {},
})

export const platform = standin(() => crypto.randomUUID())
