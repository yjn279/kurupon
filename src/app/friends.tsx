import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import {
  type ApiError,
  myProfile,
  NICKNAME_FIRST,
  NICKNAME_SECOND,
  nicknameText,
  setNickname,
  type Nickname,
} from '@/lib'
import { Button, Screen, words } from '@/ui/Controls'
import { useLoaded } from '@/ui/loaded'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** 友だち。自分の呼び名を見て、選び直す */
export default function Friends() {
  const { data, setData, load, trouble, notice, setNotice } = useLoaded(myProfile)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)

  async function choose({ first, second }: Words) {
    setBusy(true)
    try {
      setData(await setNickname(first, second))
      setChoosing(false)
    } catch (e) {
      setNotice(e as ApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen title={choosing ? '呼び名' : '友だち'} onBack={choosing ? () => setChoosing(false) : undefined}>
      {trouble ? (
        <Trouble error={trouble} onRetry={load} />
      ) : !data ? null : choosing ? (
        <Chooser from={data.nickname} busy={busy} onChoose={choose} />
      ) : (
        <ScrollView contentContainerStyle={styles.page}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`あなたの呼び名、${nicknameText(data.nickname)}。選び直す`}
            onPress={() => setChoosing(true)}
            style={styles.name}
          >
            <Text style={styles.nickname}>{nicknameText(data.nickname)}</Text>
            <Text style={styles.change}>選び直す</Text>
          </Pressable>
        </ScrollView>
      )}
      {notice && !trouble && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}

type Words = Pick<Nickname, 'first' | 'second'>

/** 左右の2列から、言葉を1つずつ選ぶ */
function Chooser({ from, busy, onChoose }: { from: Nickname; busy: boolean; onChoose: (words: Words) => void }) {
  const [picked, setPicked] = useState<Words>(from)
  return (
    <>
      <View style={styles.columns}>
        {(
          [
            ['first', NICKNAME_FIRST],
            ['second', NICKNAME_SECOND],
          ] as const
        ).map(([part, list]) => (
          <ScrollView key={part}>
            {list.map((word, i) => (
              <Pressable
                key={word}
                accessibilityRole="button"
                accessibilityState={{ selected: picked[part] === i }}
                onPress={() => setPicked({ ...picked, [part]: i })}
                style={[styles.word, picked[part] === i && styles.picked]}
              >
                <Text style={[words.body, picked[part] === i && { color: color.onPress }]}>{word}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ))}
      </View>
      <View style={styles.foot}>
        <Text style={styles.preview}>
          {NICKNAME_FIRST[picked.first]}
          {NICKNAME_SECOND[picked.second]}
        </Text>
        <Button primary label="これにする" busy={busy} onPress={() => onChoose(picked)} />
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  page: { padding: space.side, gap: space.large },
  name: { alignItems: 'center', minHeight: 44 },
  nickname: { ...words.body, fontSize: size.title, fontWeight: '900', letterSpacing: -1 },
  change: { ...words.note, color: color.press },
  columns: { flex: 1, flexDirection: 'row', gap: space.small, paddingHorizontal: space.side },
  word: { minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', padding: space.small },
  picked: { backgroundColor: color.press },
  foot: { paddingHorizontal: space.side, paddingTop: space.small, borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  preview: { ...words.body, fontSize: size.screen, paddingBottom: space.small },
})
