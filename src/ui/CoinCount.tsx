import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { listCapsules, type ApiError } from '@/lib'
import { Shop } from './Shop'
import { Button } from './Controls'
import { Glass } from './Glass'
import { messages } from './messages'
import { Animated, Pressable, Image, StyleSheet, Text, View } from 'react-native'
import { useReduceMotion } from './scene'
import { useSession } from './session'
import { color, motion, size, space } from './theme'

/** 手持ちのコインの枚数 */
export function CoinCount({ machine = false, locked = false }: { machine?: boolean; locked?: boolean }) {
  const [shop, setShop] = useState(false)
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
  const coinButton = (
    <Pressable
      accessibilityRole="button"
      disabled={locked}
      accessibilityLabel={`コイン ${coins}枚`}
      style={styles.row}
      onPress={() => setShop(true)}
    >
      <Image source={require('./images/coin.png')} style={styles.coin} />
      <Count value={coins} />
      {machine && <Text style={styles.unit}>枚</Text>}
    </Pressable>
  )
  const sheet = shop && <Shop close={() => setShop(false)} />
  // 機械の画面では、標準の帯がガラスにする
  if (machine)
    return (
      <View>
        {sheet}
        {coinButton}
      </View>
    )
  return (
    <View style={styles.column}>
      {sheet}
      <Glass style={styles.pill}>{coinButton}</Glass>
      {(count > 0 || error) && (
        <Glass style={styles.pill}>
          <Button label={error ? messages[error.code] : `未開封 ${count}`} onPress={() => router.navigate('/shelf')} />
        </Glass>
      )}
    </View>
  )
}

/** 枚数。変わったときは、増えた側か減った側から数字が入れ替わる */
function Count({ value }: { value: number }) {
  const still = useReduceMotion()
  const [slide] = useState(() => new Animated.Value(0))
  const last = useRef(value)
  useEffect(() => {
    const from = Math.sign(last.current - value) * 14
    last.current = value
    if (!from || still) return
    slide.setValue(from)
    Animated.timing(slide, { toValue: 0, duration: motion.carry, useNativeDriver: true }).start()
  }, [value, still, slide])
  const opacity = slide.interpolate({ inputRange: [-14, 0, 14], outputRange: [0, 1, 0] })
  return (
    <Animated.Text maxFontSizeMultiplier={1.4} style={[styles.number, { opacity, transform: [{ translateY: slide }] }]}>
      {value}
    </Animated.Text>
  )
}

const styles = StyleSheet.create({
  column: { maxWidth: '50%', alignItems: 'flex-end', gap: space.small, pointerEvents: 'box-none' },
  pill: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 24 },
  row: { flexDirection: 'row', minHeight: 44, alignItems: 'center', gap: 6 },
  coin: { width: 28, height: 28 },
  number: { color: color.ink, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  unit: { color: color.ink, fontSize: size.note, fontWeight: '600' },
})
