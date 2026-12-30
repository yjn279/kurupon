import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { ApiError, listCapsules, listMachines, roll, COIN_YEN, type Capsule, type Machine } from '@/lib'
import MachineStage from '@/scenes/MachineStage'
import { CoinCount } from '@/ui/CoinCount'
import { Screen } from '@/ui/Controls'
import { MachineMenu } from '@/ui/MachineMenu'
import { useOpening } from '@/ui/opening'
import { useScene } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { Shop } from '@/ui/Shop'
import { Notice, Trouble } from '@/ui/Trouble'

/** 返事が届かなかったときに、確かめ直す間隔（ミリ秒） */
const ASK_AGAIN = 2000

function rate(value: number) {
  const percent = value * 100
  const rounded = Number(percent.toFixed(2))
  return (Math.abs(percent - rounded) > 1e-8 ? '約' : '') + rounded + '%'
}

export default function MachineScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { me, refreshMe, spend } = useSession()
  const [machine, setMachine] = useState<Machine>()
  const [height, setHeight] = useState(0)
  const [error, setError] = useState<ApiError>()
  const [notice, setNotice] = useState<ApiError>()
  const [shop, setShop] = useState(false)
  const [phase, setPhase] = useState<'waiting' | 'checking' | 'ready'>('waiting')
  const [unsure, setUnsure] = useState(false)
  const [paid, setPaid] = useState<'free' | 'coin'>()
  const [capsule, setCapsule] = useState<Capsule>()
  const [taken, setTaken] = useState(false)
  /** 入れる前から持っている、あけてないカプセル */
  const kept = useRef<Capsule[]>([])
  const here = useRef(true)
  const opening = useOpening(capsule?.id, setNotice)
  const scene = useScene(setError)
  const coin = me.freeRoll ? 'free' : me.coins > 0 ? 'coin' : null
  const load = useCallback(async () => {
    setError(undefined)
    try {
      const [list, , capsules] = await Promise.all([listMachines(), refreshMe(), listCapsules()])
      const current = list.find((m) => m.id === id && m.status === 'live')
      if (!current) throw new ApiError('machine_unavailable')
      kept.current = capsules
      setMachine(current)
    } catch (e) {
      setError(e as ApiError)
    }
  }, [id, refreshMe])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  /** 返事だけが届かなかった1回を探す。読めるまで確かめ続け、その間は次のコインを受け付けない */
  async function findLost() {
    while (here.current) {
      try {
        const capsules = await listCapsules()
        return capsules.find((c) => c.machineId === id && !kept.current.some((k) => k.id === c.id))
      } catch {
        setUnsure(true)
        await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN))
      }
    }
  }
  async function insert() {
    if (!coin || phase !== 'waiting') return
    setPhase('checking')
    setPaid(coin)
    setNotice(undefined)
    let result: Capsule | undefined
    let failure: ApiError | undefined
    try {
      result = await roll(id, coin)
    } catch (e) {
      failure = e as ApiError
      if (failure.code === 'network' || failure.code === 'unexpected') result = await findLost()
    }
    setUnsure(false)
    if (result) {
      kept.current = [...kept.current, result]
      setCapsule(result)
      setPhase('ready')
      spend(coin)
    } else {
      setNotice(failure)
      setPhase('waiting')
      setPaid(undefined)
    }
    await refreshMe().catch(setNotice)
  }
  function again() {
    setPhase('waiting')
    setPaid(undefined)
    setCapsule(undefined)
    setTaken(false)
  }
  return (
    <Screen
      title={machine?.name ?? ''}
      tools={
        !taken && (
          <>
            {machine && !machine.official && !machine.mine && <MachineMenu id={id} />}
            <CoinCount machine locked={phase !== 'waiting'} />
          </>
        )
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
              {...opening}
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
              phase={phase}
              unsure={unsure}
              price={COIN_YEN}
              onCoinIn={insert}
              onShop={async () => setShop(true)}
              onTake={async () => setTaken(true)}
              onAgain={async () => again()}
              onShelf={async () => router.dismissTo('/shelf')}
            />
          )
        )}
      </View>
      {shop && <Shop close={() => setShop(false)} />}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}
