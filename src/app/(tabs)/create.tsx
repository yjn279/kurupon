import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { COIN_YEN, SET_COINS, startSet, type ApiError, type Look } from '@/lib'
import { BLANK } from '@/recipe/blank'
import { randomLook } from '@/recipe/looks'
import MachinesStage from '@/scenes/MachinesStage'
import PaintStage from '@/scenes/PaintStage'
import { BackButton, Button, Name, Waiting, words } from '@/ui/Controls'
import { Earnings } from '@/ui/Earnings'
import { yen } from '@/ui/format'
import { useLoaded } from '@/ui/loaded'
import { messages } from '@/ui/messages'
import { useOnce } from '@/ui/reply'
import { useSession } from '@/ui/session'
import { brief, MAKES, NAME_MAX, STANDARD } from '@/ui/sets'
import { Shop } from '@/ui/Shop'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'
import { loadWorkshop, useWorkshop } from '@/ui/workshop'
import { Writer } from '@/ui/Writer'

/** 自分の機械の並び。1台も無ければ、そのまま作り始める画面を出す */
export default function Create() {
  const { top, bottom } = useSafeAreaInsets()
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
        onShopClosed={() => {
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
      <ScrollView contentContainerStyle={{ paddingTop: top + space.medium, paddingBottom: bottom + space.large }}>
        <View style={[styles.row, styles.head]}>
          <Text style={styles.title}>うちの機械</Text>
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
        {/* 並びの最後の、空の台 */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="もう1台つくる"
          style={({ pressed }) => [styles.vacant, pressed && { opacity: 0.76 }]}
          onPress={() => setStarting(true)}
        >
          <Text style={styles.plus}>＋</Text>
        </Pressable>
      </ScrollView>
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
  onShopClosed,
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
  /** 買う画面では、本登録もできる。閉じたら、うちの機械を読み直す */
  onShopClosed: () => void
  scene: ReturnType<typeof useLoaded>['scene']
  /** 取り直せなかった訳 */
  notice?: ApiError
  onError: (error: ApiError) => void
}) {
  const { top, bottom } = useSafeAreaInsets()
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
  const [shop, setShop] = useState(false)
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
  const short = me.coins < SET_COINS

  async function start() {
    if (!starting.unsure && short) return setShop(true)
    const id = await starting.run(draft)
    if (!id) return
    // 待っている間に離れた人は動かさず、知らせだけを出す
    if (here.current) router.push({ pathname: '/set/[id]', params: { id } })
    else tell('機械を、作り始めました。\n「つくる」にあります。')
    onStarted()
    await Promise.all([refreshMe(), loadWorkshop()]).catch(onError)
  }
  return (
    <View style={{ flex: 1, paddingTop: top + space.medium, paddingBottom: bottom }}>
      <View style={[styles.row, styles.start]}>
        {onBack && <BackButton onPress={onBack} />}
        <Text style={styles.title}>{onBack ? 'つぎは、どんなの？' : 'どんな機械にする？'}</Text>
      </View>
      {!onBack && (
        <Text style={[styles.line, styles.lead]}>
          テーマを1つ書くと、1台分ができます。{'\n'}
          {STANDARD.min}つそろえて審査に通ると、みんながまわせます
        </Text>
      )}
      {/* 送った後は、結果が分かるまで変えられない */}
      <Name value={name} disabled={!!starting.kept} onPress={() => setText(name)} />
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
        <Text style={[words.note, styles.price]}>
          {starting.unsure
            ? (starting.error ? messages[starting.error.code] : '返事が、届いていません。') +
              '\n始まったかどうか、まだ分かりません。' +
              (starting.busy
                ? '\nつながったら、確かめます。'
                : `\nまだなら、コイン${SET_COINS}枚で始まります。\n二重には、減りません。`)
            : starting.error
              ? messages[starting.error.code] + '\nまだ始まっていません。\nコインも減っていません。'
              : notice
                ? messages[notice.code]
                : `コイン${SET_COINS}枚（${yen(COIN_YEN * SET_COINS)}）で、\n${MAKES}回まで作れます。\nはじめたら、コインは戻りません。\n手持ち　${me.coins}枚${short ? `（あと${SET_COINS - me.coins}枚）` : ''}`}
        </Text>
        <Button
          primary
          busy={starting.busy}
          label={starting.unsure ? '確かめる' : short ? 'コインを買う' : `コイン${SET_COINS}枚ではじめる`}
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
      {shop && (
        <Shop
          close={() => {
            setShop(false)
            onShopClosed()
          }}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: space.side, paddingBottom: space.medium },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  title: { flexGrow: 1, flexShrink: 1, color: color.ink, fontSize: size.title, fontWeight: '700', letterSpacing: -1 },
  start: { justifyContent: 'flex-start', gap: space.medium, paddingHorizontal: space.side },
  lead: { paddingHorizontal: space.side, paddingTop: space.small },
  vacant: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    width: 160,
    height: 96,
    borderRadius: 80,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: color.line,
  },
  plus: { color: color.press, fontSize: 34 },
  line: { color: color.ink, fontSize: size.note, fontWeight: '600' },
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
  price: { paddingBottom: space.small },
})
