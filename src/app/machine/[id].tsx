import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { ApiError, listCapsules, listMachines, roll, COIN_YEN, type Capsule, type Machine } from '@/lib'
import MachineStage from '@/scenes/MachineStage'
import { CoinCount } from '@/ui/CoinCount'
import { Screen } from '@/ui/Controls'
import { MachineMenu } from '@/ui/MachineMenu'
import { useScene } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { Shop } from '@/ui/Shop'
import { Notice, Trouble } from '@/ui/Trouble'

function rate(value: number) {
  const percent = value * 100
  const rounded = Number(percent.toFixed(2))
  return (Math.abs(percent - rounded) > 1e-8 ? '約' : '') + rounded + '%'
}

export default function MachineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { me, refreshMe } = useSession()
  const [machine, setMachine] = useState<Machine>()
  const [height, setHeight] = useState(0)
  const [error, setError] = useState<ApiError>()
  const [notice, setNotice] = useState<ApiError>()
  const [shop, setShop] = useState(false)
  const [checking, setChecking] = useState(false)
  const [paid, setPaid] = useState<'free' | 'coin'>()
  const [capsule, setCapsule] = useState<Capsule>()
  const [dropped, setDropped] = useState(false)
  const locked = useRef(false)
  const scene = useScene(setError)
  const coin = me.freeRoll ? 'free' : me.coins > 0 ? 'coin' : null
  const load = useCallback(async () => {
    setError(undefined)
    try {
      const [list] = await Promise.all([listMachines(), refreshMe(), listCapsules()])
      const current = list.find((m) => m.id === id && m.status === 'live')
      if (!current) throw new ApiError('machine_unavailable')
      setMachine(current)
    } catch (e) {
      setError(e as ApiError)
    }
  }, [id, refreshMe])
  useEffect(() => {
    void load()
  }, [load])
  async function insert() {
    if (!coin || locked.current) return
    locked.current = true
    setChecking(true)
    setNotice(undefined)
    try {
      const result = await roll(id, coin)
      setPaid(coin)
      setCapsule(result)
      await refreshMe().catch(setNotice)
    } catch (e) {
      setNotice(e as ApiError)
      await load()
      locked.current = false
    } finally {
      setChecking(false)
    }
  }
  return (
    <Screen
      title={machine?.name ?? ''}
      tools={
        <>
          {machine && !machine.official && !machine.mine && <MachineMenu id={id} />}
          <CoinCount machine locked={checking || !!capsule} />
        </>
      }
    >
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {error ? (
          <Trouble error={error} onRetry={load} />
        ) : (
          machine &&
          height > 0 && (
            <MachineStage
              {...scene}
              height={height}
              color={machine.color}
              lineup={machine.items.map((item) => ({
                id: item.id,
                recipe: item.recipe,
                silhouette: item.secret,
                label: item.secret ? '？？？' : item.name!,
                sub: rate(item.rate),
              }))}
              coin={paid ?? coin}
              phase={checking ? 'checking' : capsule ? 'ready' : 'waiting'}
              price={COIN_YEN}
              onCoinIn={insert}
              onShop={async () => setShop(true)}
              onDropped={async () => setDropped(true)}
              onTake={async () => {
                if (dropped && capsule) router.replace({ pathname: '/capsule/[id]', params: { id: capsule.id } })
              }}
            />
          )
        )}
      </View>
      {shop && <Shop close={() => setShop(false)} />}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}
