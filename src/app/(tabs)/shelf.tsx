import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { listCapsules, myMachines, listTrades, type Capsule } from '@/lib'
import ItemsStage from '@/scenes/ItemsStage'
import { takeArrival } from '@/ui/arrival'
import { Button } from '@/ui/Controls'
import { toScene } from '@/ui/items'
import { useLoaded } from '@/ui/loaded'
import { useSwapped } from '@/ui/swapped'
import { space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

async function read() {
  const [machines, capsules, trades] = await Promise.all([myMachines(), listCapsules(), listTrades()])
  return { machines, capsules, trades, arrived: takeArrival() }
}

/** 集めた品の棚 */
export default function Shelf() {
  const { top, bottom } = useSafeAreaInsets()
  const [height, setHeight] = useState(0)
  const { data, load, scene, trouble, notice, setNotice } = useLoaded(read)
  const swapped = useSwapped(data?.trades, load, setNotice)

  if (trouble) return <Trouble error={trouble} onRetry={load} />
  if (!data) return null
  const { machines, capsules, arrived } = data
  const owned = machines.flatMap(({ items }) => items).reduce((sum, item) => sum + item.owned, 0)
  // 何も無いときは、運営の機械1台分の影だけを見せる
  const empty = !owned && !capsules.length
  const sets = empty
    ? machines.filter(({ official, status }) => official && status === 'live').slice(0, 1)
    : machines.filter(({ items }) => items.some((item) => item.owned))
  return (
    <View style={{ flex: 1, paddingTop: top + space.medium, paddingBottom: bottom }}>
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {height > 0 && (
          <ItemsStage
            {...scene}
            {...swapped}
            height={height}
            title={owned ? 'うちのみんな' : 'まだ、からっぽ'}
            lead={
              owned
                ? `ぜんぶで${owned}個`
                : empty
                  ? '最初の1個を、迎えにいきませんか'
                  : 'カプセルの中で、だれかが待っています'
            }
            capsules={piles(capsules)}
            groups={sets.map(({ id, name, items }) => ({
              id,
              label: name,
              sub: `${items.filter((item) => item.owned).length} / ${items.length}`,
              items: items.map((item) => ({
                ...toScene(item, item.owned ? `手元に${item.owned}個` : 'まだ、いません'),
                silhouette: !item.owned,
                count: item.owned > 1 ? item.owned : 0,
              })),
            }))}
            arrived={swapped ? undefined : arrived}
            onOpen={async (id) => router.push({ pathname: '/capsule/[id]', params: { id } })}
            onPick={async (id) => {
              const { owned, machineId } = machines.flatMap(({ items }) => items).find((item) => item.id === id)!
              // 影を押すと、それが出る機械へ行く
              if (owned) router.push({ pathname: '/item/[id]', params: { id } })
              else router.push({ pathname: '/machine/[id]', params: { id: machineId } })
            }}
          />
        )}
      </View>
      {empty && (
        <View style={{ padding: space.side }}>
          <Button primary label="まわしにいく" onPress={() => router.navigate('/')} />
        </View>
      )}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </View>
  )
}

/** 同じ機械のカプセルは1つにまとめ、個数を添える */
const piles = (capsules: Capsule[]) =>
  capsules
    .filter(({ machineId }, i) => capsules.findIndex((other) => other.machineId === machineId) === i)
    .map(({ id, color, machineId, machineName }) => {
      const count = capsules.filter((other) => other.machineId === machineId).length
      return { id, color, label: machineName, sub: count > 1 ? `×${count}` : '' }
    })
