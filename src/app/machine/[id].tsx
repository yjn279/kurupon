import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { ApiError, listMachines, replyLost, roll, COIN_YEN, type Capsule, type Machine } from '@/lib'
import MachineStage from '@/scenes/MachineStage'
import { CoinCount } from '@/ui/CoinCount'
import { Screen } from '@/ui/Controls'
import { MachineMenu } from '@/ui/MachineMenu'
import { messages, openingMessage } from '@/ui/messages'
import { useOpening } from '@/ui/opening'
import { useScene } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { Shop } from '@/ui/Shop'
import { Notice, Trouble } from '@/ui/Trouble'
import { endTurn, startTurn, unsettledTurn, type Turn } from '@/ui/turns'

/** 返事が届かなかったときに、送り直す間隔（ミリ秒） */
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
  /** 前にこの画面を離れたときに、結果が分からなかった回 */
  const [left] = useState(() => unsettledTurn(id))
  const [phase, setPhase] = useState<'waiting' | 'checking' | 'ready'>(left ? 'checking' : 'waiting')
  const [unsure, setUnsure] = useState(!!left)
  const [paid, setPaid] = useState(left?.pay)
  const [capsule, setCapsule] = useState<Capsule>()
  const [taken, setTaken] = useState(false)
  const here = useRef(true)
  const opening = useOpening(capsule?.id, setNotice)
  const scene = useScene(setError)
  const coin = me.freeRoll ? 'free' : me.coins > 0 ? 'coin' : null
  const load = useCallback(async () => {
    setError(undefined)
    try {
      const [list] = await Promise.all([listMachines(), refreshMe()])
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
  useEffect(() => {
    here.current = true
    if (left) void settle(left)
    return () => void (here.current = false)
  }, [])

  /** 1回の結果を受け取る。返事が届かなければ、この画面にいる間、同じ番号で送り直す */
  async function settle(turn: Turn) {
    for (let lost = 0; here.current; lost++) {
      try {
        setCapsule(await roll(turn.id, id, turn.pay))
        setPhase('ready')
        // 離れていた間の分は、取り直した残高からもう減っていることがある
        if (turn !== left) spend(turn.pay)
      } catch (e) {
        if (replyLost(e as ApiError)) {
          if (lost > 0) {
            setUnsure(true)
            await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN))
          }
          continue
        }
        setNotice(e as ApiError)
        setPhase('waiting')
        setPaid(undefined)
      }
      endTurn(turn.id)
      setUnsure(false)
      await refreshMe().catch(setNotice)
      return
    }
  }
  async function insert() {
    if (!coin || phase !== 'waiting') return
    setPhase('checking')
    setPaid(coin)
    setNotice(undefined)
    await settle(startTurn(id, coin))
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
      {notice && (
        <Notice say={taken ? openingMessage(notice) : messages[notice.code]} onClose={() => setNotice(undefined)} />
      )}
    </Screen>
  )
}
