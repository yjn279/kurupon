import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Image, StyleSheet, Text, View } from 'react-native'
import { Glass } from './Glass'
import { useReduceMotion } from './scene'
import { useSession } from './session'
import { color, motion, size, space } from './theme'

const coin = require('./images/coin.png')

/** 無料の札。「無料」の印の右の「コイン×数」がきょうのあと回数、右の7つの印がたまった日数で、7つ目がたまると1回ふえる */
export function FreeTicket() {
  const { freeRolls, stamps } = useSession().me
  const still = useReduceMotion()
  return (
    <Glass style={styles.ticket}>
      <View
        accessible
        accessibilityLabel={`きょうの無料、あと${freeRolls}回。${
          stamps === 7 ? 'きょうは1回ふえています' : `あと${7 - stamps}日で1回ふえます`
        }`}
        style={styles.row}
      >
        <View style={styles.mark}>
          <View style={[styles.dot, !freeRolls && styles.usedDot]} />
          <Text maxFontSizeMultiplier={1.4} style={[styles.free, !freeRolls && styles.used]}>
            無料
          </Text>
        </View>
        <Pop on={freeRolls} still={still} style={styles.coins}>
          <Image source={coin} style={[styles.coin, !freeRolls && styles.waiting]} />
          <Text maxFontSizeMultiplier={1.4} style={[styles.count, !freeRolls && styles.used]}>
            ×{freeRolls}
          </Text>
        </Pop>
        <View style={styles.cut} />
        <View style={styles.days}>
          {Array.from({ length: 6 }, (_, i) => (
            <Pop key={i} on={i < stamps} still={still} style={[styles.day, i < stamps && styles.stamped]} />
          ))}
          <Pop on={stamps === 7} still={still} style={styles.bonus}>
            <Image source={coin} style={[styles.prize, stamps < 7 && styles.waiting]} />
            <Text maxFontSizeMultiplier={1.4} style={styles.more}>
              ＋1
            </Text>
          </Pop>
        </View>
      </View>
    </Glass>
  )
}

/** on が変わったら、大きく出て元の大きさへ戻る。動きを減らす設定では動かさない */
function Pop({ on, still, style, children }: { on: number | boolean; still: boolean; style: object; children?: ReactNode }) {
  const [scale] = useState(() => new Animated.Value(1))
  const last = useRef(on)
  useEffect(() => {
    if (last.current === on) return
    last.current = on
    if (still) return
    scale.setValue(1.6)
    Animated.timing(scale, { toValue: 1, duration: motion.carry, useNativeDriver: true }).start()
  }, [on, still, scale])
  return <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
}

const styles = StyleSheet.create({
  ticket: { borderRadius: space.medium },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: space.small,
    paddingVertical: space.small,
  },
  mark: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: color.free },
  usedDot: { backgroundColor: color.line },
  free: { color: color.ink, fontSize: size.odds, fontWeight: '600' },
  used: { color: color.quiet },
  // 枚数が変わっても、札の大きさは変えない
  coins: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, width: 64 },
  coin: { width: 28, height: 28 },
  count: { color: color.ink, fontSize: size.odds, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cut: { width: 1.5, height: 24, backgroundColor: color.line },
  days: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  day: { width: 11, height: 11, borderRadius: 6, backgroundColor: color.line },
  stamped: { backgroundColor: color.free },
  bonus: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  prize: { width: 22, height: 22 },
  waiting: { opacity: 0.35 },
  more: { color: color.ink, fontSize: size.note, fontWeight: '700' },
})
