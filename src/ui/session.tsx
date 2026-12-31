import { useSegments } from 'expo-router'
import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { type ApiError, getMe, type Me, onNewUser, startSession, watchPurchases } from '@/lib'
import { takeArrival } from './arrival'
import { messages } from './messages'
import { forgetOnce } from './reply'
import { buzz } from './scene'
import { Notices, post, Trouble } from './Trouble'
import { color, size } from './theme'
import { forgetTurns } from './turns'
import { forgetWorkshop } from './workshop'

// 利用者が変わるのは、匿名の利用者を作り直すときだけ。引き継ぎでは呼ばれず、残した物を使い続ける
onNewUser(() => {
  takeArrival()
  forgetTurns()
  forgetOnce()
  forgetWorkshop()
})

const Session = createContext<{
  me: Me
  refreshMe: () => Promise<void>
  /** どの画面にいても、下で伝える */
  tell: (words: string) => void
  /** 回した分を、残高を取り直す前に減らして見せる */
  spend: (pay: 'free' | 'coin') => void
  /** 支払いが済んで、まだ届いていないコインがある */
  unclaimed: boolean
  setUnclaimed: (unclaimed: boolean) => void
} | null>(null)

/** いまの利用者と、サーバーから取り直す関数 */
export const useSession = () => use(Session)!

/** どの画面にいても出す知らせの置き場所。下の移動がある画面では、その上に置く */
function Above({ children }: { children: ReactNode }) {
  const { bottom } = useSafeAreaInsets()
  const { fontScale } = useWindowDimensions()
  const tabs = useSegments()[0] === '(tabs)'
  return (
    <View
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFill, tabs && { bottom: bottom + size.tabBar * Math.max(1, fontScale) }]}
    >
      {children}
    </View>
  )
}

/** 利用者の用意ができてから、中の画面を出す */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [unclaimed, setUnclaimed] = useState(false)
  const refreshMe = useCallback(async () => setMe(await getMe()), [])
  const start = useCallback(() => {
    setError(null)
    startSession().then(refreshMe).catch(setError)
  }, [refreshMe])
  useEffect(start, [start])

  // 手持ちのコインが増えたら、枚数の表示が変わるのと同時に手応えを返す
  const coins = me?.coins
  const held = useRef(coins)
  useEffect(() => {
    // 最初に取ってきた枚数は、比べる前の枚数が無いので、増えたことにならない
    if (coins! > held.current!) buzz('thud')
    held.current = coins
  }, [coins])

  const started = me !== null
  useEffect(() => {
    if (!started) return
    return watchPurchases(
      () => {
        setUnclaimed(false)
        void refreshMe().catch(setError)
      },
      (error) => {
        if (error.code === 'purchase_unconfirmed') setUnclaimed(true)
        setError(error)
      },
    )
  }, [started, refreshMe])

  useEffect(() => {
    if (started && error) return post(messages[error.code], () => setError(null))
  }, [started, error])

  const spend = useCallback(
    (pay: 'free' | 'coin') =>
      setMe((me) => me && (pay === 'free' ? { ...me, freeRolls: me.freeRolls - 1 } : { ...me, coins: me.coins - 1 })),
    [],
  )

  if (!me && error) return <Trouble error={error} onRetry={start} />
  if (!me) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: color.ground }}>
        <Image source={require('../../assets/splash.png')} style={{ width: 160, height: 160 }} />
      </View>
    )
  }
  return (
    <Session value={{ me, refreshMe, tell: post, spend, unclaimed, setUnclaimed }}>
      {children}
      <Above>
        <Notices />
      </Above>
    </Session>
  )
}
