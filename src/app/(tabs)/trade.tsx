import { router, useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { acceptTrade, ApiError, cancelTrade, listMachines, listTrades, type Item, type Trade } from '@/lib'
import TradesStage from '@/scenes/TradesStage'
import { getting, giving, toScene } from '@/ui/items'
import { useScene } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { SignIn } from '@/ui/Shop'
import { space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** 応じる前、返事待ち、返事が届かず確かめる前、入れ替わった後 */
type Step = 'ask' | 'busy' | 'unsure' | 'done'

const words = {
  ask: {
    title: 'とりかえますか？',
    note: 'その場で入れ替わります。\n元には戻せません。',
    action: 'とりかえる',
    back: 'やめておく',
  },
  busy: { title: 'とりかえています', note: '', action: 'とりかえる' },
  unsure: {
    title: '電波が切れました',
    note: '入れ替わったかどうか、まだ分かりません。\nつながったら、確かめられます。',
    action: '確かめる',
  },
  done: { title: '入れ替わりました', note: '', action: 'さわってみる', back: 'もどる' },
}

const listOpen = async () => (await listTrades()).filter(({ done }) => !done)

/** 交換の一覧。左があなたの出す品、右がもらう品 */
export default function Trades() {
  const { top } = useSafeAreaInsets()
  const { me } = useSession()
  const [trades, setTrades] = useState<Trade[]>()
  const [picked, setPicked] = useState<Trade>()
  const [step, setStep] = useState<Step>('ask')
  const [signIn, setSignIn] = useState(false)
  const [height, setHeight] = useState(0)
  const [error, setError] = useState<ApiError>()
  const [notice, setNotice] = useState<ApiError>()
  const scene = useScene(setError)
  const load = useCallback(async () => {
    setError(undefined)
    await listOpen().then(setTrades).catch(setError)
  }, [])
  useFocusEffect(
    useCallback(() => {
      void load()
    }, [load]),
  )

  /** 返事が届かなかったとき、手元の数で、入れ替わったかを確かめる */
  async function settle({ id, give }: Trade) {
    try {
      const [open, machines] = await Promise.all([listOpen(), listMachines()])
      const now = machines.flatMap(({ items }) => items).find((item) => item.id === give.id)
      setTrades(open)
      if (now && now.owned > give.owned) return setStep('done')
      if (open.some((trade) => trade.id === id)) {
        setStep('ask')
        setNotice(new ApiError('network'))
      } else {
        setPicked(undefined)
        setNotice(new ApiError('trade_unavailable'))
      }
    } catch {
      setStep('unsure')
    }
  }
  async function accept(trade: Trade) {
    if (me.anonymous) return setSignIn(true)
    setNotice(undefined)
    setStep('busy')
    if (step === 'unsure') return settle(trade)
    try {
      await acceptTrade(trade.id)
      setStep('done')
    } catch (e) {
      const { code } = e as ApiError
      if (code === 'network' || code === 'unexpected') return settle(trade)
      setPicked(undefined)
      setNotice(e as ApiError)
      await load()
    }
  }
  async function cancel(id: string) {
    setNotice(undefined)
    let failure: ApiError | undefined
    await cancelTrade(id).catch((e) => (failure = e))
    try {
      const open = await listOpen()
      setTrades(open)
      // 返事だけが届かず、一覧から消えていれば、取り消せている
      if (failure?.code === 'trade_unavailable' || open.some((trade) => trade.id === id)) setNotice(failure)
    } catch (e) {
      setError(e as ApiError)
    }
  }

  if (error) return <Trouble error={error} onRetry={load} />
  const pair = (give: Item, get: Item, id: string, ready: boolean) => ({
    id,
    give: ready ? giving(give) : toScene(give),
    get: ready ? getting(get) : toScene(get),
  })
  const ready = trades?.filter(({ canAccept }) => canAccept) ?? []
  return (
    <View style={{ flex: 1, paddingTop: top + space.medium }}>
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {trades && height > 0 && (
          <TradesStage
            {...scene}
            height={height}
            title="どれ、とりかえる？"
            lead={
              ready.length
                ? `いま、${ready.length}件とりかえられます`
                : trades.some(({ mine }) => !mine)
                  ? 'いまとりかえられる物は、ありません'
                  : 'いまは、だれも出していません。\n最初のひとりに、なりませんか'
            }
            ready={ready.map((t) => pair(t.want, t.give, t.id, true))}
            mine={trades.filter(({ mine }) => mine).map((t) => pair(t.give, t.want, t.id, false))}
            others={trades
              .filter(({ mine, canAccept }) => !mine && !canAccept)
              .map((t) => pair(t.want, t.give, t.id, false))}
            swap={
              picked && {
                ...words[step],
                give: giving(picked.want),
                get: getting(picked.give),
                busy: step === 'busy',
                done: step === 'done',
              }
            }
            onPick={async (id) => {
              setStep('ask')
              setPicked(trades.find((trade) => trade.id === id))
            }}
            onCancel={cancel}
            onShelf={async () => router.navigate('/shelf')}
            onSwap={async () => {
              if (step !== 'done') return accept(picked!)
              setPicked(undefined)
              router.push({ pathname: '/item/[id]', params: { id: picked!.give.id } })
            }}
            onBack={async () => {
              setPicked(undefined)
              if (step === 'done') await load()
            }}
          />
        )}
      </View>
      {signIn && (
        <SignIn
          close={() => setSignIn(false)}
          onSignedIn={() => {
            setSignIn(false)
            void load()
          }}
        />
      )}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </View>
  )
}
