import { useEffect, useRef, useState } from 'react'
import { newId, replyLost, type ApiError } from '@/lib'

/** 送り直す間隔（ミリ秒） */
const INTERVAL = 2000

export const network = ({ code }: ApiError) => code === 'network'

/**
 * 結果が分かるまで、同じ番号で送り直す。send は、済んだ番号を送っても最初の結果が返る操作。
 * goOn が偽になったら、分からないまま undefined で終える
 */
export async function untilReply<Result>(
  send: () => Promise<Result>,
  goOn: () => boolean,
  /** 送り直してよい失敗か */
  again: (error: ApiError) => boolean,
  /** 待ってから送り直すとき */
  onWait: (error: ApiError) => void,
): Promise<Result | undefined> {
  for (let tries = 0; goOn(); tries++) {
    try {
      return await send()
    } catch (e) {
      const error = e as ApiError
      if (!again(error)) throw error
      // 通信が一瞬切れただけなら、待たずに送り直して気づかせない
      if (!tries && network(error)) continue
      onWait(error)
      await new Promise((resolve) => setTimeout(resolve, INTERVAL))
    }
  }
}

type Kept<Body> = { id: string; body: Body }
const KEPT = 'once'
const read = (): Record<string, Kept<unknown>> => JSON.parse(localStorage.getItem(KEPT) ?? '{}')
export const forgetOnce = () => localStorage.removeItem(KEPT)

/**
 * コインやお金が動くので、2度はしない操作。結果が分かるまで番号と中身を端末に残し、画面を離れても、
 * アプリを開き直しても、次に run を呼んだときに同じ番号で送り直す
 */
export function useOnce<Body, Result>(
  name: string,
  send: (id: string, body: Body) => Promise<Result>,
  /** 済んだことが、ほかで分かっている番号か */
  done: (id: string) => boolean = () => false,
) {
  const [kept, setKept] = useState(() => {
    const one = read()[name] as Kept<Body> | undefined
    return one && !done(one.id) ? one : undefined
  })
  /** 送ったが、結果が分からない */
  const [unsure, setUnsure] = useState(!!kept)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError>()
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  function keep(one?: Kept<Body>) {
    localStorage.setItem(KEPT, JSON.stringify({ ...read(), [name]: one }))
    setKept(one)
  }
  /** 済んだら結果を返す。結果が分からない間に呼ぶと、body ではなく、残した中身で確かめる */
  async function run(body: Body) {
    const one = kept ?? { id: newId(), body }
    keep(one)
    setBusy(true)
    setError(undefined)
    try {
      const result = await untilReply(
        () => send(one.id, one.body),
        () => here.current,
        network,
        () => setUnsure(true),
      )
      if (result === undefined) return
      keep()
      setUnsure(false)
      return result
    } catch (e) {
      const failure = e as ApiError
      setError(failure)
      setUnsure(replyLost(failure))
      if (!replyLost(failure)) keep()
    } finally {
      setBusy(false)
    }
  }
  return { run, kept: kept?.body, unsure, busy, error }
}
