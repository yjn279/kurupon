// 見本用の iPhone の代役。Apple でサインインと App Store は呼ばず、買うときは端末の確認を1回出す
import 'expo-sqlite/localStorage/install'
import { uuid } from 'expo'
import { Alert } from 'react-native'
import type { Platform, Transaction } from '../api.ts'
import { ApiError } from '../errors.ts'

export const platform: Platform = {
  newId: () => uuid.v4(),
  apple: async () => ({ authorizationCode: 'demo', link: async () => true, signIn: async () => {} }),
  product: async () => undefined,
  purchase: (productId) =>
    new Promise<Transaction>((resolve, reject) => {
      const coins = productId.replace('com.yjn279.kurupon.coin', '')
      Alert.alert('見本なので、お金はかかりません', `コインを${coins}枚、受け取りますか？`, [
        { text: 'やめる', style: 'cancel', onPress: () => reject(new ApiError('purchase_cancelled')) },
        { text: '受け取る', onPress: () => resolve({ jws: '', finish: async () => {} }) },
      ])
    }),
  unfinished: async () => [],
  onPurchase: () => () => {},
}
