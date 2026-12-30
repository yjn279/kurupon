import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ApiError } from '@/lib'
import { messages } from './messages'
import { color, size, space } from './theme'

/** 画面を出せなかったとき。言葉と、もう一度のボタン */
export function Trouble({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  return (
    <View style={styles.page}>
      <Text accessibilityRole="alert" style={styles.words}>
        {messages[error.code]}
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry} style={styles.button}>
        <Text style={styles.buttonWords}>もう一度</Text>
      </Pressable>
    </View>
  )
}

/** 画面はそのままで、下の主ボタンのすぐ上に出す知らせ。押すと消える */
export function Notice({ onClose, ...news }: { onClose: () => void } & ({ error: ApiError } | { say: string })) {
  const { bottom } = useSafeAreaInsets()
  return (
    <Pressable
      accessibilityRole="alert"
      accessibilityHint="押すと消えます"
      onPress={onClose}
      style={[styles.notice, { bottom: Math.max(space.medium, bottom) + size.button + 10 }]}
    >
      <Text style={styles.noticeWords}>{'say' in news ? news.say : messages[news.error.code]}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', gap: space.large, padding: space.side, backgroundColor: color.ground },
  words: { color: color.ink, fontSize: size.body, fontWeight: '700', textAlign: 'center' },
  button: {
    minHeight: size.button,
    justifyContent: 'center',
    paddingHorizontal: space.large,
    borderRadius: size.button / 2,
    backgroundColor: color.press,
  },
  buttonWords: { color: color.onPress, fontSize: size.body, fontWeight: '800', textAlign: 'center' },
  notice: {
    position: 'absolute',
    left: space.side,
    right: space.side,
    minHeight: size.button,
    justifyContent: 'center',
    paddingHorizontal: space.large,
    paddingVertical: space.medium,
    borderRadius: size.button / 2,
    backgroundColor: color.ink,
  },
  noticeWords: { color: color.ground, fontSize: size.body, fontWeight: '700', textAlign: 'center' },
})
