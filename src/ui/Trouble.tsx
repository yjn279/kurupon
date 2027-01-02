import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ApiError } from '@/lib'
import { Button } from './Controls'
import { Glass } from './Glass'
import { messages } from './messages'
import { color, size, space } from './theme'

/** 画面を出せなかったとき。言葉と、次に押すボタン */
export function Trouble({
  error,
  onRetry,
  retry = 'もう一度',
}: {
  error: ApiError
  onRetry: () => void
  retry?: string
}) {
  return (
    <View style={styles.page}>
      <Text accessibilityRole="alert" style={styles.words}>
        {messages[error.code]}
      </Text>
      <Button primary label={retry} onPress={onRetry} />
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
  const say = messages[error.code]
  const close = useRef(onClose)
  close.current = onClose
  useFocusEffect(useCallback(() => post(say, () => close.current()), [say]))
  return null
}

/** 知らせの置き場。画面のいちばん下に自分の段を取り、重ならないように画面の側が縮む。いちばん後に現れた置き場が1つだけ出し、押すと消えて次を出す */
export function Notices() {
  const { bottom } = useSafeAreaInsets()
  // 登録し直すと並び順が変わるので、登録の関数は置き場ごとに1つ
  const [board] = useState(() => {
    let own: () => void
    return {
      join: (update: () => void) => {
        own = update
        boards.add(own)
        show(news)
        return () => {
          boards.delete(own)
          show(news)
        }
      },
      first: () => ([...boards].at(-1) === own ? news[0] : undefined),
    }
  })
  const first = useSyncExternalStore(board.join, board.first)
  if (!first) return null
  const next = () => {
    const same = news.filter(({ words }) => words === first.words)
    show(news.filter(({ words }) => words !== first.words))
    same.forEach(({ close }) => close?.())
  }
  return (
    <Pressable
      accessibilityRole="alert"
      onPress={next}
      style={[styles.place, { marginBottom: Math.max(space.side, bottom) }]}
    >
      <Glass style={styles.notice}>
        <Text style={styles.noticeWords}>{first.words}</Text>
      </Glass>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', gap: space.large, padding: space.side, backgroundColor: color.ground },
  words: { color: color.ink, fontSize: size.body, fontWeight: '600', textAlign: 'center' },
  place: { marginTop: space.small, marginHorizontal: space.side },
  notice: {
    minHeight: size.button,
    justifyContent: 'center',
    paddingHorizontal: space.large,
    paddingVertical: space.medium,
    borderRadius: size.button / 2,
  },
  noticeWords: { color: color.ink, fontSize: size.body, fontWeight: '600', textAlign: 'center' },
})
