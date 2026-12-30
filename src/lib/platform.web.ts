// 見本用の代役。Apple でサインインはすぐ成功し、支払いは代役のサーバーが直接コインを足す
import type { Platform } from './api.ts'

export const platform: Platform = {
  newId: () => crypto.randomUUID(),
  apple: async () => ({ authorizationCode: 'demo', link: async () => true, signIn: async () => {} }),
  product: async () => undefined,
  purchase: async () => ({ jws: '', finish: async () => {} }),
  unfinished: async () => [],
  onPurchase: () => () => {},
}
