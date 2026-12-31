import { router } from 'expo-router'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { listMachines } from '@/lib'
import MachinesStage from '@/scenes/MachinesStage'
import { CoinCount } from '@/ui/CoinCount'
import { useLoaded } from '@/ui/loaded'
import { useSession } from '@/ui/session'
import { color, size, space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** 機械の並び */
export default function Machines() {
  const { top } = useSafeAreaInsets()
  const { me, refreshMe } = useSession()
  const {
    data: machines,
    load,
    scene,
    trouble,
    notice,
    setNotice,
  } = useLoaded(async () => {
    const [list] = await Promise.all([listMachines(), refreshMe()])
    return list
  })

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingTop: top + space.medium, paddingBottom: space.large }}>
        <View style={styles.head}>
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
            {me.freeRolls > 0 && <View style={styles.dot} />}
            <Text style={styles.freeWords}>
              {me.freeRolls > 0 ? 'きょうの無料' : 'きょうの無料は、またあした'}
            </Text>
          </View>
        </View>
        {trouble ? (
          <Trouble error={trouble} onRetry={load} />
        ) : machines && (
          <MachinesStage
            {...scene}
            dom={{ matchContents: true, scrollEnabled: false }}
            machines={machines
              .filter(({ status }) => status === 'live')
              .map(({ id, name, color, capsuleColor, shape, items }) => ({
                id,
                name,
                color,
                capsuleColor,
                shape,
                sample: items[0].recipe,
              }))}
            onPick={async (id) => router.push({ pathname: '/machine/[id]', params: { id } })}
          />
        )}
      </ScrollView>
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
  free: { flexDirection: 'row', alignItems: 'center', gap: space.small },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.free },
  freeWords: { flexShrink: 1, color: color.ink, fontSize: size.note, fontWeight: '700' },
})
