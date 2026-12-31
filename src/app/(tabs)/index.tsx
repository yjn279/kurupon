import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { listMachines, type ApiError, type Cursor, type Label } from '@/lib'
import MachinesStage from '@/scenes/MachinesStage'
import { CoinCount } from '@/ui/CoinCount'
import { Button } from '@/ui/Controls'
import { FreeTicket } from '@/ui/FreeTicket'
import { listEpoch } from '@/ui/listing'
import { useLoaded } from '@/ui/loaded'
import { useSession } from '@/ui/session'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** ラベルの札の列。横に送る */
function Chips({ chips, chosen }: { chips: { name: string; on: boolean; press: () => void }[]; chosen: string }) {
  return (
    // 列が替わると、左の端から出す
    <ScrollView key={chosen} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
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
  )
}

/** 機械の並び */
export default function Machines() {
  const { top } = useSafeAreaInsets()
  const { refreshMe } = useSession()
  const [height, setHeight] = useState(0)
  /** 選んだラベル。無ければ、すべて */
  const [label, setLabel] = useState<number>()
  const wanted = useRef(label)
  const { data, load, scene, trouble, notice, setNotice } = useLoaded(async () => {
    const [page] = await Promise.all([readFirst(), refreshMe()])
    return page
  })
  /** 最初のページ。読む間に選び直したら読み直して、遅れて届いた前のラベルの返事は出さない */
  async function readFirst() {
    let of, epoch, page
    do {
      of = wanted.current
      epoch = `${listEpoch()}:${of}`
      page = await listMachines(of)
    } while (of !== wanted.current)
    return { ...page, label: of, epoch }
  }
  const choose = (next: number | undefined) => {
    wanted.current = next
    setLabel(next)
  }
  async function pick(next: number | undefined) {
    choose(next)
    // 読めなければ、出ている並びのラベルに戻す
    if (!(await load()) && wanted.current === next) choose(data!.label)
  }
  /** 続きのページ。読めなければ知らせて null を返し、次に端まで送った時にまた頼む */
  const more = (after: Cursor) =>
    listMachines(data!.label, after).catch((error: ApiError) => {
      setNotice(error)
      return null
    })
  const labels = data?.labels ?? []
  /** 選んだ大分類。小分類を選んでいる時は、その親 */
  const big = labels.find(({ id }) => id === label)?.parent ?? label
  /** 選んである札をもう一度押すと、1つ上に戻る */
  const chip = ({ id, parent, name }: Label) => ({
    name,
    on: id === label || id === big,
    press: () => void pick(id === label ? (parent ?? undefined) : id),
  })
  const small = labels.filter(({ parent }) => parent !== null && parent === big)

  return (
    <View style={{ flex: 1 }}>
      <View style={[styles.head, { paddingTop: top + space.medium }]}>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="このアプリについて"
            onPress={() => router.push('/about')}
            style={({ pressed }) => [styles.brand, pressed && { opacity: 0.76 }]}
          >
            <Image source={require('@/ui/images/mark.png')} style={styles.mark} />
            <Text style={styles.brandWords}>くるポン</Text>
            <View style={styles.info}>
              <View style={styles.point} />
              <View style={styles.stem} />
            </View>
          </Pressable>
          <CoinCount />
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          どれ、まわす？
        </Text>
        <View style={styles.free}>
          <FreeTicket />
        </View>
        {/* 1ページに収まらない時に出す。絞った並びでは、戻れるようにいつも出す */}
        {data && (data.label !== undefined || data.next) && (
          <View style={styles.labels}>
            <Chips
              chosen="big"
              chips={[
                { name: 'すべて', on: label === undefined, press: () => void pick(undefined) },
                ...labels.filter(({ parent }) => parent === null).map(chip),
              ]}
            />
            {small.length > 0 && <Chips chosen={String(big)} chips={small.map(chip)} />}
          </View>
        )}
      </View>
      {/* 隠れている間の高さ0は使わない。並びを作り直すと、読んだ続きと送った位置が消える */}
      <View style={{ flex: 1 }} onLayout={(e) => setHeight((old) => e.nativeEvent.layout.height || old)}>
        {trouble ? (
          <Trouble error={trouble} onRetry={load} />
        ) : data?.label !== undefined && !data.machines.length ? (
          <View style={styles.none}>
            <Text style={styles.noneWords}>この分類の機械は、いまありません。</Text>
            <Button primary label="すべての機械を見る" onPress={() => void pick(undefined)} />
          </View>
        ) : (
          data &&
          height > 0 && (
            <MachinesStage
              {...scene}
              height={height}
              machines={data.machines}
              next={data.next}
              epoch={data.epoch}
              onMore={more}
              onPick={async (id) => router.push({ pathname: '/machine/[id]', params: { id } })}
            />
          )
        )}
      </View>
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </View>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: space.side, paddingBottom: space.large, gap: space.medium },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 44, maxWidth: '100%' },
  info: {
    marginLeft: space.small,
    width: 17,
    height: 17,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: color.quiet,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1.5,
  },
  point: { width: 2.5, height: 2.5, borderRadius: 2, backgroundColor: color.quiet },
  stem: { width: 2, height: 5, borderRadius: 1, backgroundColor: color.quiet },
  mark: { width: 32, height: 32 },
  brandWords: { flexShrink: 1, color: color.ink, fontSize: size.brand, fontWeight: '900', letterSpacing: -2 },
  title: { color: color.ink, fontSize: size.title, fontWeight: '900', letterSpacing: -1 },
  free: { alignItems: 'flex-start' },
  // 画面の端まで使い、右の札が途中で切れて見えるようにする
  labels: { marginHorizontal: -space.side, gap: space.small },
  chips: { paddingHorizontal: space.side, gap: space.small },
  chip: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.side,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 999,
  },
  chosen: { borderColor: color.press, backgroundColor: color.press },
  chipWords: { color: color.ink, fontSize: size.body, fontWeight: '800' },
  none: { flex: 1, justifyContent: 'center', gap: space.large, padding: space.side },
  noneWords: { color: color.ink, fontSize: size.body, fontWeight: '700', textAlign: 'center' },
})
