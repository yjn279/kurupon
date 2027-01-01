import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  acceptTrade,
  ApiError,
  cancelTrade,
  listMachines,
  listTrades,
  nicknameText,
  replyLost,
  type Item,
  type Trade,
} from '@/lib'
import TradesStage from '@/scenes/TradesStage'
import { farewell, getting, giving, toScene, wished } from '@/ui/items'
import { useLoaded } from '@/ui/loaded'
import { useSession } from '@/ui/session'
import { SignIn } from '@/ui/Shop'
import { useSwapped } from '@/ui/swapped'
import { space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

/** 応じる前、返事待ち、返事が届かず送り直す前 */
const ask = {
  title: 'とりかえますか？',
  note: 'その場で入れ替わります。\n元には戻せません。',
  action: 'とりかえる',
  back: 'やめておく',
}
const words = {
  ask,
  busy: { ...ask, title: 'とりかえています' },
  unsure: {
    title: '電波が切れました',
    note: '入れ替わったかどうか、まだ分かりません。\nつながったら、確かめられます。',
    action: '確かめる',
  },
}

/** 交換の一覧。左があなたの出す品、右がもらう品 */
export default function Trades() {
  const { top } = useSafeAreaInsets()
  const { me, tell } = useSession()
  const [picked, setPicked] = useState<Trade>()
  const [step, setStep] = useState<keyof typeof words>('ask')
  /** サインインの案内を出した理由。済んだら、その続きへ進む */
  const [signIn, setSignIn] = useState<'accept' | 'friends'>()
  const [height, setHeight] = useState(0)
  const { data, setData, load, scene, trouble, notice, setNotice } = useLoaded(listTrades)
  const swapped = useSwapped(picked ? undefined : data, load, setNotice)

  async function accept(trade: Trade) {
    if (me.anonymous) return setSignIn('accept')
    setStep('busy')
    try {
      await acceptTrade(trade.id)
      const { id, give, want } = trade
      const mine = { ...trade, give: want, want: await received(give), done: true }
      setData((trades = []) => [mine, ...trades.filter((other) => other.id !== id)])
      setPicked(undefined)
    } catch (e) {
      const error = e as ApiError
      if (replyLost(error)) return setStep('unsure')
      setPicked(undefined)
      await load()
      setNotice(error)
    }
  }
  /** 取り消す前に成立していたら、取り直した一覧に、成立した交換として入っている */
  async function cancel(id: string) {
    const failure = await cancelTrade(id).then(
      () => undefined,
      (e: ApiError) => e,
    )
    if (!failure) {
      setNotice(undefined)
      setData((current) => current?.filter((trade) => trade.id !== id))
      return tell('取り消しました')
    }
    const trades = await load()
    if (!trades) {
      if (replyLost(failure)) {
        setNotice(undefined)
        tell('取り消せたか、まだ分かりません。\nもう一度「取り消す」で、確かめられます。')
      }
      return
    }
    const trade = trades.find((trade) => trade.id === id)
    if (!trade) tell('取り消しました')
    else if (!trade.done) setNotice(failure)
  }
  /** 引き継いだ後の持ち物で、同じ交換を見せ直す */
  async function signedIn(id: string) {
    const trades = await load()
    const again = trades?.find((trade) => trade.id === id && trade.canAccept)
    setPicked(again)
    setSignIn(undefined)
    if (trades && !again) setNotice(new ApiError('trade_unavailable'))
  }

  if (trouble) return <Trouble error={trouble} onRetry={load} />
  const trades = data?.filter(({ done }) => !done)
  const ready = trades?.filter(({ canAccept }) => canAccept) ?? []
  const mine = trades?.filter(({ mine }) => mine) ?? []
  const others = trades?.filter(({ mine, canAccept }) => !mine && !canAccept) ?? []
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
                : others.length
                  ? 'いまとりかえられる物は、ありません'
                  : mine.length
                    ? 'いまあるのは、自分が出した物だけです'
                    : 'いまは、だれも出していません。\n最初のひとりに、なりませんか'
            }
            ready={bundle(ready).map(([t, count]) => ({
              id: t.id,
              give: giving(t.want),
              get: getting(t.give),
              count,
              from: from(t),
            }))}
            mine={mine.map((t) => ({ id: t.id, give: toScene(t.give), get: wished(t.want), count: 1 }))}
            others={bundle(others).map(([t, count]) => ({
              id: t.id,
              give: toScene(t.want),
              get: wished(t.give),
              count,
              from: from(t),
            }))}
            onPick={async (id) => {
              setStep('ask')
              setPicked(trades.find((trade) => trade.id === id))
            }}
            onCancel={cancel}
            onFriends={async () => (me.anonymous ? setSignIn('friends') : router.push('/friends'))}
            onShelf={async () => router.navigate('/shelf')}
            {...(swapped ?? {
              swap: picked && {
                ...words[step],
                id: picked.id,
                give: giving(picked.want),
                get: getting(picked.give),
                warning: step === 'unsure' ? undefined : farewell(picked.want),
                busy: step === 'busy',
                done: false,
              },
              onSwap: () => accept(picked!),
              onBack: async () => setPicked(undefined),
            })}
          />
        )}
      </View>
      {signIn && (
        <SignIn
          close={() => setSignIn(undefined)}
          onSignedIn={() => {
            if (signIn === 'accept') return void signedIn(picked!.id)
            setSignIn(undefined)
            router.push('/friends')
          }}
        />
      )}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </View>
  )
}

/** 手に入れた後の品。持っていなかったシークレットの名前は、手元に来てから読める */
async function received(item: Item): Promise<Item> {
  if (item.name !== null) return { ...item, owned: item.owned + 1 }
  const machines = await listMachines()
  return machines.flatMap(({ items }) => items).find(({ id }) => id === item.id)!
}

const from = ({ nickname }: Trade) => (nickname ? nicknameText(nickname) : undefined)

/** 同じ組み合わせは、いちばん古い1つにまとめ、件数を添える */
function bundle(trades: Trade[]) {
  const bundles = new Map<string, [Trade, number]>()
  for (const trade of trades) {
    const pair = trade.give.id + trade.want.id
    bundles.set(pair, [trade, (bundles.get(pair)?.[1] ?? 0) + 1])
  }
  return [...bundles.values()]
}
