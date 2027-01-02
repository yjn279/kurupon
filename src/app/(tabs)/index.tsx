import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Image, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { listMachines, type ApiError, type Cursor, type Label } from '@/lib'
import MachinesStage from '@/scenes/MachinesStage'
import { CoinCount } from '@/ui/CoinCount'
import { FreeTicket } from '@/ui/FreeTicket'
import { Glass } from '@/ui/Glass'
import { listEpoch } from '@/ui/listing'
import { useLoaded } from '@/ui/loaded'
import { useSession } from '@/ui/session'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** ラベルの札の列。横に送る */
function Chips({ chips, chosen }: { chips: { name: string; on: boolean; press: () => void }[]; chosen: string }) {
  return (
    <Glass style={styles.labels}>
      {/* 列が替わると、左の端から出す */}
      <ScrollView
        key={chosen}
        horizontal
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
      >
        {chips.map(({ name, on, press }) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            aria-selected={on}
            onPress={press}
            style={({ pressed }) => [styles.chip, on && styles.chosen, pressed && { opacity: 0.76 }]}
          >
            <Text style={[styles.chipWords, on && { color: color.onPress }]}>{name}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </Glass>
  )
}

/**
 * iOS で時計の所を押した知らせを受ける。一覧は部品の中の一部の領域で送っていて、知らせが届かない。
 * 先頭にいる送りには知らせが来ないので、高さ1だけ送った位置で待つ
 */
function TopTap({ onTap }: { onTap: () => void }) {
  const scroll = useRef<ScrollViewInstance>(null)
  const wait = () => scroll.current?.scrollTo({ y: 1, animated: false })
  return (
    <ScrollView
      ref={scroll}
      style={styles.topTap}
      contentContainerStyle={{ height: 2 }}
      showsVerticalScrollIndicator={false}
      onContentSizeChange={wait}
      onScrollToTop={() => {
        wait()
        onTap()
      }}
    />
  )
}

/** 機械の並び */
export default function Machines() {
  const { top, bottom } = useSafeAreaInsets()
  const { refreshMe } = useSession()
  const [height, setHeight] = useState(0)
  /** 並びの上に浮かぶ物の高さ */
  const [over, setOver] = useState(0)
  /** 時計の所を押した回数 */
  const [topped, setTopped] = useState(0)
  /** 選んだラベル。無ければ、すべて */
  const [label, setLabel] = useState<number>()
  const wanted = useRef(label)
  const choose = (next: number | undefined) => {
    wanted.current = next
    setLabel(next)
  }
  const { data, load, scene, trouble, notice, setNotice } = useLoaded(
    async () => {
      const of = wanted.current
      const epoch = `${listEpoch()}:${of}`
      const [page] = await Promise.all([listMachines(of), refreshMe()])
      return { ...page, label: of, epoch }
    },
    // 読めなければ、出ている並びのラベルに戻す
    (shown) => choose(shown?.label),
  )
  function pick(next: number | undefined) {
    choose(next)
    void load()
  }
  /** 続きのページ。読めなければ知らせて null を返し、並びを送るとまた頼む */
  const more = (after: Cursor) =>
    listMachines(data!.label, after).then(
      (page) => {
        setNotice(undefined)
        return page
      },
      (error: ApiError) => {
        setNotice(error)
        return null
      },
    )
  const labels = data?.labels ?? []
  /** 選んだ大分類。小分類を選んでいる時は、その親 */
  const big = labels.find(({ id }) => id === label)?.parent ?? label
  /** 選んである札をもう一度押すと、1つ上に戻る */
  const chip = ({ id, parent, name }: Label) => ({
    name,
    on: id === label || id === big,
    press: () => pick(id === label ? (parent ?? undefined) : id),
  })
  const small = labels.filter(({ parent }) => parent !== null && parent === big)

  return (
    <View style={{ flex: 1 }}>
      {/* 隠れている間の高さ0は使わない。並びを作り直すと、読んだ続きと送った位置が消える */}
      <View style={{ flex: 1 }} onLayout={(e) => setHeight((old) => e.nativeEvent.layout.height || old)}>
        {trouble ? (
          <Trouble error={trouble} onRetry={load} />
        ) : data?.label !== undefined && !data.machines.length ? (
          <View style={styles.none}>
            <Text style={styles.noneWords}>この分類の機械は、いまありません。</Text>
          </View>
        ) : (
          data &&
          height > 0 &&
          over > 0 && (
            <MachinesStage
              {...scene}
              height={height}
              over={over}
              under={bottom + space.large}
              machines={data.machines}
              next={data.next}
              epoch={data.epoch}
              topped={topped}
              onMore={more}
              onPick={async (id) => router.push({ pathname: '/machine/[id]', params: { id } })}
            />
          )
        )}
      </View>
      {/* 並びの上に浮かべる。すき間では、下の並びを触れる */}
      <View
        style={[styles.float, { paddingTop: top + space.small }]}
        onLayout={(e) => setOver((old) => e.nativeEvent.layout.height || old)}
      >
        <View style={styles.row}>
          <Glass style={styles.about}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="このアプリについて"
              onPress={() => router.push('/about')}
              style={({ pressed }) => [styles.aboutPress, pressed && { opacity: 0.76 }]}
            >
              <Image source={require('@/ui/images/mark.png')} style={styles.mark} />
            </Pressable>
          </Glass>
          <View style={styles.free}>
            <FreeTicket />
          </View>
          <CoinCount />
        </View>
        {/* 1ページに収まらない時に出す。絞った並びでは、戻れるようにいつも出す */}
        {data && (data.label !== undefined || data.next) && (
          <>
            <Chips
              chosen="big"
              chips={[
                { name: 'すべて', on: label === undefined, press: () => pick(undefined) },
                ...labels.filter(({ parent }) => parent === null).map(chip),
              ]}
            />
            {small.length > 0 && <Chips chosen={String(big)} chips={small.map(chip)} />}
          </>
        )}
      </View>
      {/* 部品より後ろに置く。先に置くと、下の移動がこれを画面の送りとして扱う */}
      <TopTap onTap={() => setTopped((n) => n + 1)} />
      {notice && !trouble && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </View>
  )
}

const styles = StyleSheet.create({
  float: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: space.medium,
    paddingBottom: space.small,
    gap: space.small,
    pointerEvents: 'box-none',
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.small, pointerEvents: 'box-none' },
  about: { borderRadius: 24 },
  aboutPress: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 32, height: 32 },
  free: { flex: 1, pointerEvents: 'box-none' },
  // 丸い面の中で送り、端の札が途中で切れて見えるようにする
  labels: { borderRadius: 24, overflow: 'hidden' },
  chips: { flexGrow: 1, padding: 2 },
  chip: {
    flexGrow: 1,
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.side,
    borderRadius: 999,
  },
  chosen: { backgroundColor: color.press },
  chipWords: { color: color.ink, fontSize: size.body, fontWeight: '700' },
  topTap: { position: 'absolute', top: 0, left: 0, right: 0, height: 1 },
  none: { flex: 1, justifyContent: 'center', padding: space.side },
  noneWords: { color: color.ink, fontSize: size.body, fontWeight: '600', textAlign: 'center' },
})
