import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { listCapsules, type ApiError } from '@/lib'
import { Shop } from './Shop'
import { Unopened } from './Unopened'
import { Button } from './Controls'
import { messages } from './messages'
import { Pressable, Image, StyleSheet, Text, View } from 'react-native'
import { useSession } from './session'
import { color, size } from './theme'

/** 手持ちのコインの枚数 */
export function CoinCount({ machine = false, locked = false }: { machine?: boolean; locked?: boolean }) {
  const [shop, setShop] = useState(false)
  const [shelf, setShelf] = useState(false)
  const [count, setCount] = useState(0)
  const [error, setError] = useState<ApiError>()
  useFocusEffect(
    useCallback(() => {
      if (!machine && !shop)
        listCapsules()
          .then((list) => {
            setCount(list.length)
            setError(undefined)
          })
          .catch(setError)
    }, [machine, shop]),
  )
  const { coins } = useSession().me
  return (
    <View style={[styles.row, { flexWrap: 'wrap', alignContent: 'center' }]}>
      {!machine && (count > 0 || error) && (
        <Button label={error ? messages[error.code] : `未開封 ${count}`} onPress={() => setShelf(true)} />
      )}
      {shelf && <Unopened close={() => setShelf(false)} />}
      {shop && <Shop close={() => setShop(false)} />}
      <Pressable
        accessibilityRole="button"
        disabled={locked}
        accessibilityLabel={`コイン ${coins}枚`}
        style={styles.row}
        onPress={() => setShop(true)}
      >
        <Image source={require('./images/coin.png')} style={styles.coin} />
        <Text style={styles.number}>{coins}</Text>
        <Text style={styles.unit}>枚</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', minHeight: 44, alignItems: 'center', gap: 6 },
  coin: { width: 32, height: 32 },
  number: { color: color.ink, fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  unit: { color: color.ink, fontSize: size.note, fontWeight: '700' },
})
