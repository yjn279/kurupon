// iPhone の Apple でサインインと App Store
import 'expo-sqlite/localStorage/install'
import { uuid } from 'expo'
import * as AppleAuthentication from 'expo-apple-authentication'
import {
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getPendingTransactionsIOS,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Purchase,
} from 'expo-iap'
import type { Platform, Transaction } from './api.ts'
import { ApiError } from './errors.ts'

async function apple() {
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
  }).catch((cause) => {
    if (cause.code === 'ERR_REQUEST_CANCELED') throw new ApiError('sign_in_cancelled', { cause })
    throw cause
  })
  const { identityToken: token, authorizationCode } = credential
  if (!token || !authorizationCode) throw new Error('Apple の確認の結果が足りません')
  return {
    authorizationCode,
    link: async (client) => {
      const { error } = await client.auth.linkIdentity({ provider: 'apple', token })
      if (error?.code === 'identity_already_exists') return false
      if (error) throw error
      return true
    },
    signIn: async (client) => {
      const { error } = await client.auth.signInWithIdToken({ provider: 'apple', token })
      if (error) throw error
    },
  } satisfies Awaited<ReturnType<Platform['apple']>>
}

const STORE_CODES: Partial<Record<ErrorCode, ApiError['code']>> = {
  [ErrorCode.UserCancelled]: 'purchase_cancelled',
  [ErrorCode.DeferredPayment]: 'purchase_pending',
  [ErrorCode.Pending]: 'purchase_pending',
  [ErrorCode.NetworkError]: 'network',
}

const storeError = (cause: { code?: ErrorCode }) =>
  new ApiError((cause.code && STORE_CODES[cause.code]) || 'store_unavailable', { cause })

const toTransaction = (purchase: Purchase): Transaction => ({
  // iOS の purchaseToken は、Apple が署名した取引
  jws: purchase.purchaseToken!,
  finish: () => finishTransaction({ purchase, isConsumable: true }),
})

// 支払いの結果は、戻り値ではなくこの2つの知らせで届く
let waiting: { token: string; resolve: (transaction: Transaction) => void; reject: (error: ApiError) => void } | null =
  null
const listeners = new Set<(transaction: Transaction) => void>()

purchaseUpdatedListener((purchase) => {
  const token = 'appAccountToken' in purchase ? purchase.appAccountToken : null
  const mine = waiting && token?.toLowerCase() === waiting.token.toLowerCase() ? waiting : null
  if (purchase.purchaseState === 'pending') mine?.reject(new ApiError('purchase_pending'))
  else if (mine) mine.resolve(toTransaction(purchase))
  else listeners.forEach((listener) => listener(toTransaction(purchase)))
})
purchaseErrorListener((error) => waiting?.reject(storeError(error)))

let connecting: Promise<unknown> | null = null
const connect = () =>
  (connecting ??= initConnection().catch((error) => {
    connecting = null
    throw storeError(error)
  }))

export const platform: Platform = {
  newId: () => uuid.v4(),
  apple,
  async product(productId) {
    await connect()
    const products = await fetchProducts({ skus: [productId], type: 'in-app' }).catch((error) => {
      throw storeError(error)
    })
    return products?.find((product) => product.id === productId)
  },
  async purchase(productId, appAccountToken) {
    await connect()
    if (waiting) throw new Error('購入の途中です')
    try {
      return await new Promise<Transaction>((resolve, reject) => {
        waiting = { token: appAccountToken, resolve, reject }
        requestPurchase({ request: { apple: { sku: productId, appAccountToken } }, type: 'in-app' }).catch((error) =>
          reject(storeError(error)),
        )
      })
    } finally {
      waiting = null
    }
  },
  async unfinished() {
    await connect()
    return (await getPendingTransactionsIOS()).map(toTransaction)
  },
  onPurchase(listener) {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  },
}
