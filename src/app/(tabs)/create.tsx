import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { COIN_YEN, startSet, type ApiError, type Look } from '@/lib'
import { BLANK } from '@/recipe/blank'
import { randomLook } from '@/recipe/looks'
import MachinesStage from '@/scenes/MachinesStage'
import PaintStage from '@/scenes/PaintStage'
import { BackButton, Button, Waiting, words } from '@/ui/Controls'
import { Earnings } from '@/ui/Earnings'
import { yen } from '@/ui/format'
import { useLoaded } from '@/ui/loaded'
import { messages } from '@/ui/messages'
import { useOnce } from '@/ui/reply'
import { useSession } from '@/ui/session'
import { brief, MAKES, NAME_MAX, STANDARD } from '@/ui/sets'
import { Shop, SignIn } from '@/ui/Shop'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'
import { loadWorkshop, useWorkshop } from '@/ui/workshop'
import { Writer } from '@/ui/Writer'

/** 自分の機械の並び。1台も無ければ、そのまま1台目を作り始める */
export default function Create() {
  const { top } = useSafeAreaInsets()
  const { me, refreshMe } = useSession()
  const { machines, jobs } = useWorkshop()
  const [starting, setStarting] = useState(false)
  /** 次に始める機械の名前と見た目。始める画面を閉じても残す */
  const [draft, setDraft] = useState(newDraft)
  const [earnings, setEarnings] = useState(false)
  const { load, scene, trouble, notice, setNotice } = useLoaded(() => Promise.all([loadWorkshop(), refreshMe()]))

  if (trouble && !(machines && notice)) return <Trouble error={trouble} onRetry={load} />
  if (!machines) return <Waiting />
  if (starting || !machines.length) {
    return (
      <Start
        onBack={machines.length ? () => setStarting(false) : undefined}
        known={(id) => machines.some((machine) => machine.id === id)}
        draft={draft}
        onDraft={setDraft}
        onStarted={() => {
          setStarting(false)
          setDraft(newDraft())
        }}
        onSignedIn={() => {
          setStarting(true)
          void load()
        }}
        scene={scene}
        notice={notice}
        onError={setNotice}
      />
    )
  }
  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ paddingTop: top + space.medium, paddingBottom: space.large }}>
        <View style={[styles.row, styles.head]}>
          <Text accessibilityRole="header" style={styles.title}>
            うちの機械
          </Text>
          <Pressable accessibilityRole="button" style={styles.earned} onPress={() => setEarnings(true)}>
            <Text style={styles.line}>収益　{yen(me.payableYen)}</Text>
            <View style={styles.chevron} />
          </Pressable>
        </View>
        <MachinesStage
          {...scene}
          dom={{ matchContents: true, scrollEnabled: false }}
          machines={machines.map((machine) => ({
            id: machine.id,
            name: machine.name,
            color: machine.color,
            capsuleColor: machine.capsuleColor,
            shape: machine.shape,
            sample: machine.items[0]?.recipe ?? BLANK,
            ...brief(
              machine,
              jobs.filter((job) => job.machineId === machine.id),
            ),
          }))}
          onPick={async (id) => router.push({ pathname: '/set/[id]', params: { id } })}
        />
      </ScrollView>
      <View style={styles.foot}>
        <Button primary label="もう1台つくる" onPress={() => setStarting(true)} />
      </View>
      {earnings && <Earnings close={() => setEarnings(false)} />}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </View>
  )
}

type Draft = { name: string; look: Look }
const newDraft = (): Draft => ({ name: '名前はまだない', look: randomLook() })

/** 名前と色と形を決めて、作り始める */
function Start({
  onBack,
  known,
  draft,
  onDraft,
  onStarted,
  onSignedIn,
  scene,
  notice,
  onError,
}: {
  onBack?: () => void
  /** もう並びにある機械か */
  known: (id: string) => boolean
  draft: Draft
  onDraft: (draft: Draft) => void
  onStarted: () => void
  onSignedIn: () => void
  scene: ReturnType<typeof useLoaded>['scene']
  /** 取り直せなかった訳 */
  notice?: ApiError
  onError: (error: ApiError) => void
}) {
  const { top } = useSafeAreaInsets()
  const { me, refreshMe, tell } = useSession()
  const starting = useOnce('start', (id, { name, look }: Draft) => startSet(id, name, look).then(() => id), known)
  // 送った後は、結果が分かるまで、送った中身を見せる
  const { name, look } = starting.kept ?? draft
  const [text, setText] = useState<string>()
  // 端末に残っていた中身は、失敗が分かった後も選んだままにする
  useEffect(() => {
    if (starting.kept) onDraft(starting.kept)
  }, [])
  const [height, setHeight] = useState(0)
  const [sheet, setSheet] = useState<'sign-in' | 'shop'>()
  /** この画面が見えているか */
  const here = useRef(false)
  useFocusEffect(
    useCallback(() => {
      here.current = true
      return () => {
        here.current = false
      }
    }, []),
  )
  const free = me.nextSetCoins === 0
  const short = !free && me.coins < me.nextSetCoins
  /** 値段のほかに、伝えることが無い */
  const plain = !starting.unsure && !starting.error && !notice

  async function start() {
    if (!starting.unsure) {
      if (me.anonymous) return setSheet('sign-in')
      if (short) return setSheet('shop')
    }
    const id = await starting.run(draft)
    if (!id) return
    // 待っている間に離れた人は動かさず、知らせだけを出す
    if (here.current) router.push({ pathname: '/set/[id]', params: { id } })
    else tell('機械を、作り始めました。\n「つくる」にあります。')
    onStarted()
    await Promise.all([refreshMe(), loadWorkshop()]).catch(onError)
  }
  /** 本登録から戻った。値段が変わっていなければ、そのまま始める */
  const [signedIn, setSignedIn] = useState(false)
  useEffect(() => {
    if (!signedIn || me.anonymous) return
    setSignedIn(false)
    if (free) void start()
  }, [signedIn, me])

  return (
    <View style={{ flex: 1, paddingTop: top + space.medium }}>
      <View style={[styles.row, { paddingRight: space.side, paddingLeft: onBack ? 0 : space.side }]}>
        {onBack && <BackButton onPress={onBack} />}
        <Text accessibilityRole="header" style={styles.title}>
          {onBack ? 'つぎは、どんなの？' : 'どんな機械にする？'}
        </Text>
      </View>
      {!onBack && (
        <Text style={[styles.line, styles.lead]}>
          テーマを1つ書くと、1台分ができます。{'\n'}
          {STANDARD.min}つそろえて審査に通ると、みんながまわせます
        </Text>
      )}
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {height > 0 && (
          <PaintStage
            {...scene}
            height={height}
            look={look}
            sample={BLANK}
            // 送った後は、結果が分かるまで変えられない
            onPaint={async (change) => {
              if (!starting.kept) onDraft({ name, look: { ...look, ...change } })
            }}
          />
        )}
      </View>
      <View style={styles.foot}>
        <Button label={`${name}　なおす`} disabled={!!starting.kept} onPress={() => setText(name)} />
        <View style={styles.price}>
          {plain && free && <View style={styles.dot} />}
          <Text style={words.note} accessibilityLiveRegion="polite">
            {starting.unsure
              ? (starting.error ? messages[starting.error.code] : '返事が、届いていません。') +
                '\n始まったかどうか、まだ分かりません。' +
                (starting.busy
                  ? '\nつながったら、確かめます。'
                  : free
                    ? '\nもう一度おしても、1台だけです。'
                    : `\nまだなら、コイン${me.nextSetCoins}枚で始まります。\n二重には、減りません。`)
              : starting.error
                ? messages[starting.error.code] + '\nまだ始まっていません。\nコインも減っていません。'
                : notice
                  ? messages[notice.code]
                  : free
                    ? `1台目は、無料です\n${MAKES}回まで作れます`
                    : `コイン${me.nextSetCoins}枚（${yen(COIN_YEN * me.nextSetCoins)}）で、${MAKES}回まで作れます。\nはじめたら、コインは戻りません。\n手持ち　${me.coins}枚${short ? `（あと${me.nextSetCoins - me.coins}枚）` : ''}`}
          </Text>
        </View>
        <Button
          primary
          busy={starting.busy}
          label={
            starting.unsure
              ? '確かめる'
              : free
                ? '無料ではじめる'
                : short
                  ? 'コインを買う'
                  : `コイン${me.nextSetCoins}枚ではじめる`
          }
          onPress={start}
        />
      </View>
      {text !== undefined && (
        <Writer
          title="機械の名前は？"
          value={text}
          onChange={setText}
          max={NAME_MAX}
          note="審査に出すまで、なおせます。"
          action="これにする"
          onDone={(next) => {
            onDraft({ name: next, look })
            setText(undefined)
          }}
          onClose={() => setText(undefined)}
        />
      )}
      {sheet === 'sign-in' && (
        <SignIn
          close={() => setSheet(undefined)}
          onSignedIn={() => {
            setSheet(undefined)
            setSignedIn(true)
            onSignedIn()
          }}
        >
          <Text style={words.body}>機械をつくる前に</Text>
        </SignIn>
      )}
      {sheet === 'shop' && <Shop close={() => setSheet(undefined)} />}
    </View>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: space.side, paddingBottom: space.medium },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  title: { flexGrow: 1, color: color.ink, fontSize: size.title, fontWeight: '900', letterSpacing: -1 },
  lead: { paddingHorizontal: space.side, paddingTop: space.small },
  line: { color: color.ink, fontSize: size.note, fontWeight: '700' },
  earned: { flexDirection: 'row', alignItems: 'center', gap: space.small, minHeight: 44 },
  chevron: {
    width: 8,
    height: 8,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderColor: color.ink,
    transform: [{ rotate: '45deg' }],
  },
  foot: { paddingHorizontal: space.side, paddingTop: space.small, paddingBottom: space.side },
  price: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.small,
    paddingBottom: space.small,
  },
  dot: { alignSelf: 'flex-start', marginTop: space.small, width: 10, height: 10, borderRadius: 5, backgroundColor: color.free },
})
