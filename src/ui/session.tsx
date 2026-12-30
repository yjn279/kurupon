import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react'
import { type ApiError, getMe, type Me, startSession, watchPurchases } from '@/lib'
import { Notice, Trouble } from './Trouble'

const Session = createContext<{
  me: Me
  refreshMe: () => Promise<void>
  /** どの画面にいても、下で伝える */
  tell: (words: string) => void
} | null>(null)

/** いまの利用者と、サーバーから取り直す関数 */
export const useSession = () => use(Session)!

/** 利用者の用意ができてから、中の画面を出す */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [news, tell] = useState('')
  const refreshMe = useCallback(async () => setMe(await getMe()), [])
  const start = useCallback(() => {
    setError(null)
    startSession().then(refreshMe).catch(setError)
  }, [refreshMe])
  useEffect(start, [start])

  const started = me !== null
  useEffect(() => {
    if (started) return watchPurchases(() => void refreshMe().catch(setError), setError)
  }, [started, refreshMe])

  if (!me) return error && <Trouble error={error} onRetry={start} />
  return (
    <Session value={{ me, refreshMe, tell }}>
      {children}
      {error && <Notice error={error} onClose={() => setError(null)} />}
      {news !== '' && <Notice say={news} onClose={() => tell('')} />}
    </Session>
  )
}
