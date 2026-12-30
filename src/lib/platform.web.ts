// 確認用の Web の代役。サインインは手元のサーバーのメール登録、支払いは npm run store が署名する取引
import type { Platform, Transaction } from './api.ts'
import { ApiError } from './errors.ts'
import { COIN_YEN } from './model.ts'

const STORE_URL = 'http://127.0.0.1:8787'

/** web-apple-id が同じなら同じ口座。口座の利用者番号（Apple の sub にあたる）は、サインインのときに覚える */
async function apple() {
  const id = localStorage.getItem('web-apple-id') ?? crypto.randomUUID()
  localStorage.setItem('web-apple-id', id)
  const account = { email: `${id}@web.example.com`, password: `web-${id}` }
  const subject = `web-apple-sub:${id}`
  return {
    authorizationCode: `web:${localStorage.getItem(subject)}`,
    link: async (client) => {
      const { data, error } = await client.auth.updateUser(account)
      if (error?.code === 'email_exists') return false
      if (error) throw error
      localStorage.setItem(subject, data.user.id)
      return true
    },
    signIn: async (client) => {
      const { data, error } = await client.auth.signInWithPassword(account)
      if (error) throw error
      localStorage.setItem(subject, data.user.id)
    },
  } satisfies Awaited<ReturnType<Platform['apple']>>
}

// App Store と同じく、完了していない取引は端末に残る
const unfinished = (): string[] => JSON.parse(localStorage.getItem('web-unfinished') ?? '[]')
const keep = (transactions: string[]) => localStorage.setItem('web-unfinished', JSON.stringify(transactions))

const toTransaction = (jws: string): Transaction => ({
  jws,
  finish: async () => keep(unfinished().filter((other) => other !== jws)),
})

export const platform: Platform = {
  newId: () => crypto.randomUUID(),
  apple,
  async product(productId) {
    return { price: Number(productId.replace('com.yjn279.kurupon.coin', '')) * COIN_YEN, currency: 'JPY' }
  },
  async purchase(productId, appAccountToken) {
    const outcome = localStorage.getItem('web-store')
    if (outcome === 'cancel') throw new ApiError('purchase_cancelled')
    if (outcome === 'pending') throw new ApiError('purchase_pending')
    const response = await fetch(`${STORE_URL}/transaction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, appAccountToken }),
    }).catch((cause) => {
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
}
