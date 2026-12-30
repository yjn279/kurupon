import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { seeTrade, type ApiError, type Trade } from '@/lib'
import { arrive } from './arrival'
import { got, toScene } from './items'

/** 交換を送った後の、返事が届かなかった失敗。済んだかどうかは、同じ番号で送り直すと分かる */
export const replyLost = ({ code }: ApiError) => code === 'network' || code === 'unexpected'

/**
 * 成立した交換を、1件ずつ1回だけ見せる。見せると一覧から消えるので、閉じるまではここで持つ。
 * 返す値は、そのまま一覧の部品へ渡す
 */
export function useSwapped(trades: Trade[] | undefined, load: () => Promise<unknown>, fail: (e: ApiError) => void) {
  const [received, setReceived] = useState<Trade[]>([])
  const [closed, setClosed] = useState(0)
  const fresh = trades?.filter(({ id, done }) => done && !received.some((known) => known.id === id))
  if (fresh?.length) setReceived([...received, ...fresh])
  const trade = received[closed]
  useEffect(() => {
    if (!trade) return
    arrive(trade.want.id)
    if (trade.mine) seeTrade(trade.id).catch(fail)
  }, [trade?.id])
  if (!trade) return
  const close = () => setClosed(closed + 1)
  return {
    swap: {
      id: trade.id,
      give: toScene(trade.give),
      get: got(trade.want),
      title: '入れ替わりました',
      note: '',
      action: 'さわってみる',
      back: 'もどる',
      busy: false,
      done: true,
    },
    onSwap: async () => {
      close()
      router.push({ pathname: '/item/[id]', params: { id: trade.want.id } })
    },
    onBack: async () => {
      close()
      await load()
    },
  }
}
