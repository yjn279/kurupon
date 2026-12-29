import { Image, StyleSheet, Text, View } from 'react-native'
import { useSession } from './session'
import { color, size } from './theme'

/** 手持ちのコインの枚数 */
export function CoinCount() {
  const { coins } = useSession().me
  return (
    <View accessible accessibilityLabel={`コイン ${coins}枚`} style={styles.row}>
      <Image source={require('./images/coin.png')} style={styles.coin} />
      <Text style={styles.number}>{coins}</Text>
      <Text style={styles.unit}>枚</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  coin: { width: 32, height: 32 },
  number: { color: color.ink, fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  unit: { color: color.ink, fontSize: size.note, fontWeight: '700' },
})
