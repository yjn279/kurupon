import { router } from 'expo-router'
import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, AppState, Image, StyleSheet, View, type ViewStyle } from 'react-native'
import { type ApiError, getMe, type Me, onNewUser, onSessionLost, startSession, watchPurchases } from '@/lib'
import { takeArrival } from './arrival'
import { Glass } from './Glass'
import { useAnyWaiting } from './loaded'
import { messages } from './messages'
import { forgetOnce } from './reply'
import { buzz } from './scene'
import { Notices, post, Trouble } from './Trouble'
import { color } from './theme'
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
  /** 支払いが済んで、まだ届いていないコインがある */
  unclaimed: boolean
  setUnclaimed: (unclaimed: boolean) => void
} | null>(null)

/** いまの利用者と、サーバーから取り直す関数 */
export const useSession = () => use(Session)!

/** 読み込み中の表示。短い待ちでちらつかないように、1秒たってから出す */
function Loading({ style }: { style?: ViewStyle }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 1000)
    return () => clearTimeout(timer)
  }, [])
  if (!slow) return null
  return (
    <View pointerEvents="none" style={[styles.loading, style]}>
      <Glass style={styles.spinner}>
        <ActivityIndicator color={color.quiet} />
      </Glass>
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
  // 利用者を始め直す間は中の画面を外し、前の利用者の物が残らない最初の画面から出し直す
  useEffect(
    () =>
      onSessionLost((restarted) => {
        router.dismissTo('/')
        setMe(null)
        setError(null)
        post(messages.session_lost)
        restarted.then(refreshMe).catch(setError)
      }),
    [refreshMe],
  )
  const loading = useAnyWaiting()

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

  // 日本の0時に無料の回数が変わるので取り直す。全員が同時に問い合わせないように、5秒〜1分ずらす。
  // 裏にいる間はタイマーが進まないので、前面に戻った時も取り直して掛け直す
  useEffect(() => {
    if (!started) return
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      clearTimeout(timer)
      const untilMidnight = 86_400_000 - ((Date.now() + 9 * 3_600_000) % 86_400_000)
      timer = setTimeout(update, untilMidnight + 5000 + Math.random() * 55_000)
    }
    const update = () => {
      schedule()
      void refreshMe().catch(setError)
    }
    schedule()
    const awake = AppState.addEventListener('change', (state) => {
      if (state === 'active') update()
    })
    return () => {
      clearTimeout(timer)
      awake.remove()
    }
  }, [started, refreshMe])

  useEffect(() => {
    if (started && error) return post(messages[error.code], () => setError(null))
  }, [started, error])

  if (!me && error) return <Trouble error={error} onRetry={start} />
  if (!me) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: color.ground }}>
        <Image source={require('../../assets/splash.png')} style={{ width: 160, height: 160 }} />
        <Loading style={{ top: '50%' }} />
      </View>
    )
  }
  return (
    <Session value={{ me, refreshMe, tell: post, unclaimed, setUnclaimed }}>
      <View style={styles.app}>
        <View style={styles.screen}>
          {children}
          {loading && <Loading />}
        </View>
        <Notices />
      </View>
    </Session>
  )
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: color.ground },
  screen: { flex: 1 },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  spinner: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
})
