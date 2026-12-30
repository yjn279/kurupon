import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useSyncExternalStore } from 'react'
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

type News = { words: string; close?: () => void }
let news: News[] = []
const boards = new Set<() => void>()
function show(next: News[]) {
  news = next
  boards.forEach((update) => update())
}

/** 知らせを1つ足し、取り下げる関数を返す */
export function post(words: string, close?: () => void) {
  const one = { words, close }
  show([...news, one])
  return () => show(news.filter((other) => other !== one))
}

/** 画面はそのままで、うまくいかなかったことを下で伝える。画面が見えている間だけ出す */
export function Notice({ error, onClose }: { error: ApiError; onClose: () => void }) {
  const close = useRef(onClose)
  close.current = onClose
  useFocusEffect(useCallback(() => post(messages[error.code], () => close.current()), [error]))
  return null
}

/** 知らせの置き場。主ボタンのすぐ上に1つだけ出し、押すと消えて次を出す */
export function Notices() {
  const { bottom } = useSafeAreaInsets()
  const first = useSyncExternalStore(
    (update) => {
      boards.add(update)
      return () => boards.delete(update)
    },
    () => news[0],
  )
  if (!first) return null
  function next() {
    const same = news.filter(({ words }) => words === first.words)
    show(news.filter(({ words }) => words !== first.words))
    same.forEach(({ close }) => close?.())
  }
  return (
    <Pressable
      accessibilityRole="alert"
      accessibilityHint="押すと消えます"
      onPress={next}
      style={[styles.notice, { bottom: Math.max(space.medium, bottom) + size.button + 10 }]}
    >
      <Text style={styles.noticeWords}>{first.words}</Text>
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
