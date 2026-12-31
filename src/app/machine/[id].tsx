import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { ApiError, listMachines, roll, setWant, COIN_YEN, type Capsule, type Machine } from '@/lib'
import MachineStage from '@/scenes/MachineStage'
import { CoinCount } from '@/ui/CoinCount'
import { Screen } from '@/ui/Controls'
import { percent } from '@/ui/format'
import { FreeTicket } from '@/ui/FreeTicket'
import { MachineMenu } from '@/ui/MachineMenu'
import { messages, openingMessage } from '@/ui/messages'
import { useOpening } from '@/ui/opening'
import { network, untilReply } from '@/ui/reply'
import { useScene } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { Shop } from '@/ui/Shop'
import { space } from '@/ui/theme'
import { Tilted } from '@/ui/tilt'
import { Notice, Trouble } from '@/ui/Trouble'
import { endTurn, startTurn, unsettledTurn, type Turn } from '@/ui/turns'

/** エラーが返り、本人が確かめるまで送り直さない回 */
const paused = new WeakSet<Turn>()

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
  const [phase, setPhase] = useState<'waiting' | 'checking' | 'unsure' | 'ready'>(
    left ? (paused.has(left) ? 'unsure' : 'checking') : 'waiting',
  )
  const [unsure, setUnsure] = useState(!!left)
  const [paid, setPaid] = useState(left?.pay)
  const [capsule, setCapsule] = useState<Capsule>()
  const [taken, setTaken] = useState(false)
  const here = useRef(true)
  /** 「ほしい」は、押した順に届ける */
  const wanting = useRef(Promise.resolve())
  const opening = useOpening(capsule?.id, setNotice)
  const scene = useScene(setError)
  const coin = me.freeRolls > 0 ? 'free' : me.coins > 0 ? 'coin' : null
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
    if (left && phase === 'checking') void settle(left)
    return () => void (here.current = false)
  }, [])

  /** 1回の結果を受け取る。返事が届かなければ、この画面にいる間、同じ番号で送り直す */
  async function settle(turn: Turn) {
    try {
      const next = await untilReply(
        () => roll(turn.id, id, turn.pay),
        () => here.current,
        network,
        () => setUnsure(true),
      )
      if (!next) return
      setCapsule(next)
      setPhase('ready')
      // 離れていた間の分は、取り直した残高からもう減っていることがある
      if (turn !== left) spend(turn.pay)
    } catch (e) {
      if ((e as ApiError).code === 'unexpected') {
        paused.add(turn)
        setPhase('unsure')
        return
      }
      setNotice(e as ApiError)
      setPhase('waiting')
      setPaid(undefined)
    }
    endTurn(turn.id)
    setUnsure(false)
    await refreshMe().catch(setNotice)
  }
  async function insert() {
    if (phase === 'unsure') {
      const turn = unsettledTurn(id)
      if (!turn || !paused.has(turn)) return
      paused.delete(turn)
      setPhase('checking')
      return settle(turn)
    }
    if (!coin || phase !== 'waiting') return
    setPhase('checking')
    setPaid(coin)
    setNotice(undefined)
    await settle(startTurn(id, coin))
  }
  /** 押した所をすぐ変え、届かなければ戻して知らせる */
  function want(itemId: string, wanted: boolean) {
    const mark = (value: boolean) =>
      setMachine(
        (current) =>
          current && {
            ...current,
            items: current.items.map((item) => (item.id === itemId ? { ...item, wanted: value } : item)),
          },
      )
    mark(wanted)
    wanting.current = wanting.current
      .then(() => setWant(itemId, wanted))
      .catch((e: ApiError) => {
        mark(!wanted)
        setNotice(e)
      })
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
      <View style={{ alignItems: 'center', paddingVertical: space.small }}>
        <FreeTicket />
      </View>
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {error ? (
          <Trouble error={error} onRetry={load} />
        ) : (
          machine &&
          height > 0 && (
            <Tilted when={taken}>
              {(ref) => (
                <MachineStage
                  ref={ref}
                  {...scene}
                  {...opening}
                  height={height}
                  look={{ color: machine.color, capsuleColor: machine.capsuleColor, shape: machine.shape }}
                  lineup={machine.items.map((item) => ({
                    id: item.id,
                    recipe: item.recipe,
                    silhouette: item.secret,
                    label: item.secret ? '？？？' : item.name!,
                    sub: percent(item.rate),
                    wanted: item.wanted,
                  }))}
                  onWant={async (itemId, wanted) => want(itemId, wanted)}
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
              )}
            </Tilted>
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
