import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Image, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ApiError, listMachines, type Machine } from '@/lib'
import MachinesStage from '@/scenes/MachinesStage'
import { CoinCount } from '@/ui/CoinCount'
import { useSession } from '@/ui/session'
import { color, size, space } from '@/ui/theme'
import { Trouble } from '@/ui/Trouble'

/** 機械の並び */
export default function Machines() {
  const { top } = useSafeAreaInsets()
  const { fontScale } = useWindowDimensions()
  const { me, refreshMe } = useSession()
  const [machines, setMachines] = useState<Machine[] | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const load = useCallback(() => {
    setError(null)
    Promise.all([listMachines().then(setMachines), refreshMe()]).catch(setError)
  }, [refreshMe])
  useFocusEffect(load)

  if (error) return <Trouble error={error} onRetry={load} />
  return (
    <ScrollView contentContainerStyle={{ paddingTop: top + space.medium, paddingBottom: space.large }}>
      <View style={styles.head}>
        <View style={styles.row}>
          <View style={styles.brand}>
            <Image source={require('@/ui/images/mark.png')} style={styles.mark} />
            <Text style={styles.brandWords}>くるポン</Text>
          </View>
          <CoinCount />
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          どれ、まわす？
        </Text>
        <View style={styles.free}>
          {me.freeRoll && <View style={styles.dot} />}
          <Text style={styles.freeWords}>
            {me.freeRoll ? 'きょうの無料　どれか1台で1回' : 'きょうの無料は、またあした'}
          </Text>
        </View>
      </View>
      {machines && (
        <MachinesStage
          dom={{ matchContents: true, scrollEnabled: false }}
          fontScale={fontScale}
          machines={machines
            .filter(({ status }) => status === 'live')
            .map(({ id, name, color, items }) => ({ id, name, color, sample: items[0].recipe }))}
          onPick={async (id) => router.push({ pathname: '/machine/[id]', params: { id } })}
          onError={async (message) => setError(new ApiError('unexpected', { cause: message }))}
        />
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: space.side, paddingBottom: space.medium, gap: space.medium },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  mark: { width: 32, height: 32 },
  brandWords: { color: color.ink, fontSize: size.brand, fontWeight: '900', letterSpacing: -2 },
  title: { color: color.ink, fontSize: size.title, fontWeight: '800', letterSpacing: -1 },
  free: { flexDirection: 'row', alignItems: 'center', gap: space.small },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.free },
  freeWords: { flexShrink: 1, color: color.ink, fontSize: size.note, fontWeight: '700' },
})
