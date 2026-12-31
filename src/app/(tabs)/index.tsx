import { router } from 'expo-router'
import { useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { listMachines, type ApiError, type Cursor } from '@/lib'
import MachinesStage from '@/scenes/MachinesStage'
import { CoinCount } from '@/ui/CoinCount'
import { FreeTicket } from '@/ui/FreeTicket'
import { listEpoch } from '@/ui/listing'
import { useLoaded } from '@/ui/loaded'
import { useSession } from '@/ui/session'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** 機械の並び */
export default function Machines() {
  const { top } = useSafeAreaInsets()
  const { refreshMe } = useSession()
  const [height, setHeight] = useState(0)
  const { data, load, scene, trouble, notice, setNotice } = useLoaded(async () => {
    const epoch = listEpoch()
    const [page] = await Promise.all([listMachines(), refreshMe()])
    return { ...page, epoch }
  })
  /** 続きのページ。読めなければ知らせて null を返し、次に端まで送った時にまた頼む */
  const more = (after: Cursor) =>
    listMachines(undefined, after).catch((error: ApiError) => {
      setNotice(error)
      return null
    })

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
      </View>
      {/* 隠れている間の高さ0は使わない。並びを作り直すと、読んだ続きと送った位置が消える */}
      <View style={{ flex: 1 }} onLayout={(e) => setHeight((old) => e.nativeEvent.layout.height || old)}>
        {trouble ? (
          <Trouble error={trouble} onRetry={load} />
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
})
