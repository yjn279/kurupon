import { router } from 'expo-router'
import { useState } from 'react'
import { Keyboard, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  addFriend,
  ApiError,
  listFriends,
  myProfile,
  NICKNAME_FIRST,
  NICKNAME_SECOND,
  nicknameText,
  readCode,
  removeFriend,
  setNickname,
  type Friend,
  type Nickname,
} from '@/lib'
import { Button, Dots, Phrases, Screen, words } from '@/ui/Controls'
import { useLoaded } from '@/ui/loaded'
import { Confirm } from '@/ui/Sheet'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

const read = async () => {
  const [profile, friends] = await Promise.all([myProfile(), listFriends()])
  return { ...profile, friends }
}

/** 友だち。自分の呼び名と合言葉を見て、もらった合言葉を入れ、友だちの棚へ進む */
export default function Friends() {
  const { data, setData, load, trouble, notice, setNotice } = useLoaded(read)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [entered, setEntered] = useState('')
  /** やめるかを確かめている、待ち中の相手 */
  const [quitting, setQuitting] = useState<Friend>()

  /** 1つずつ行い、失敗は下で伝える */
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setNotice(undefined)
    try {
      await work()
    } catch (e) {
      setNotice(e instanceof ApiError ? e : new ApiError('unexpected', { cause: e }))
    } finally {
      setBusy(false)
    }
  }
  const choose = ({ first, second }: Words) =>
    run(async () => {
      const profile = await setNickname(first, second)
      setData({ ...data!, ...profile })
      setChoosing(false)
    })
  const give = () =>
    run(async () => {
      await Share.share({ message: `くるポンの合言葉は ${data!.code} です。「こうかん」の「友だち」に入れてね。` })
    })
  const add = () =>
    run(async () => {
      Keyboard.dismiss()
      await addFriend(readCode(entered))
      setEntered('')
      await load()
    })
  const cancel = ({ id }: Friend) =>
    run(async () => {
      await removeFriend(id)
      await load()
    })

  return (
    <Screen title={choosing ? '呼び名' : '友だち'} onBack={choosing ? () => setChoosing(false) : undefined}>
      {trouble ? (
        <Trouble error={trouble} onRetry={load} />
      ) : !data ? null : choosing ? (
        <Chooser from={data.nickname} busy={busy} onChoose={choose} />
      ) : (
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`あなたの呼び名、${nicknameText(data.nickname)}。選び直す`}
            onPress={() => setChoosing(true)}
            style={styles.name}
          >
            <Text style={styles.nickname}>{nicknameText(data.nickname)}</Text>
            <Text style={styles.change}>選び直す</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`あなたの合言葉 ${data.code} を送る`}
            disabled={busy}
            onPress={give}
            style={({ pressed }) => [styles.give, pressed && { opacity: 0.76 }]}
          >
            <Text style={words.note}>あなたの合言葉</Text>
            <Text style={styles.code}>{data.code}</Text>
            <Text style={styles.change}>タップして送る</Text>
          </Pressable>
          <TextInput
            accessibilityLabel="もらった合言葉"
            placeholder="もらった合言葉"
            placeholderTextColor={color.quiet}
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="done"
            value={entered}
            onChangeText={setEntered}
            onSubmitEditing={() => entered && !busy && add()}
            style={styles.input}
          />
          <View>
            {data.friends.map((one) =>
              one.friend ? (
                <Pressable
                  key={one.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${nicknameText(one.nickname)}のたなを見る`}
                  onPress={() => router.push({ pathname: '/friend/[id]', params: { id: one.id } })}
                  style={styles.row}
                >
                  <Text style={styles.friend}>{nicknameText(one.nickname)}</Text>
                  <Text style={styles.change}>たなを見る</Text>
                </Pressable>
              ) : (
                <Pressable
                  key={one.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${nicknameText(one.nickname)}を待っています。やめる`}
                  disabled={busy}
                  onPress={() => setQuitting(one)}
                  style={styles.row}
                >
                  <View style={styles.waiting}>
                    <Text style={[styles.friend, { color: color.quiet }]}>{nicknameText(one.nickname)}</Text>
                    <Text style={styles.next}>{'待っています。\n相手も、あなたの合言葉を\n入れると友だちに。'}</Text>
                  </View>
                  <Dots />
                </Pressable>
              ),
            )}
          </View>
        </ScrollView>
      )}
      {quitting && (
        <Confirm
          title="待つのをやめますか？"
          action="待つのをやめる"
          close={() => setQuitting(undefined)}
          onAction={() => {
            setQuitting(undefined)
            void cancel(quitting)
          }}
        >
          <Phrases parts={[`「${nicknameText(quitting.nickname)}」を`, '待っています。']} />
        </Confirm>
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
  nickname: { ...words.body, fontSize: size.title, fontWeight: '700', letterSpacing: -1 },
  change: { ...words.note, color: color.press },
  give: { alignItems: 'center', gap: space.small },
  code: { ...words.body, fontSize: size.reveal, fontWeight: '700', letterSpacing: 3 },
  input: {
    minHeight: size.button,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: size.button / 2,
    paddingHorizontal: space.large,
    color: color.ink,
    fontSize: size.body,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.small,
    minHeight: size.button,
    paddingVertical: space.medium,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  friend: { color: color.ink, fontSize: size.body, fontWeight: '700', flexShrink: 1 },
  waiting: { flex: 1, gap: 2 },
  next: { color: color.quiet, fontSize: size.note, fontWeight: '600' },
  columns: { flex: 1, flexDirection: 'row', gap: space.small, paddingHorizontal: space.side },
  word: { minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', padding: space.small },
  picked: { backgroundColor: color.press },
  foot: { paddingHorizontal: space.side, paddingTop: space.small, borderTopWidth: StyleSheet.hairlineWidth, borderColor: color.line },
  preview: { ...words.body, fontSize: size.screen, paddingBottom: space.small },
})
