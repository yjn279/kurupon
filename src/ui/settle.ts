import { useState } from 'react'
import { ApiError } from '@/lib'

/**
 * サーバーを1度だけ変える操作。電波が切れたときは、返事だけが届かなかったのかもしれないので、find でサーバーを見て成否を決める。
 * find は、済んでいればその結果、済んでいなければ undefined を返す。find も届かない間は unsure になり、
 * 次に run を呼んでも操作はせず、確かめるだけにする
 */
export function useOnce<Result>(act: () => Promise<Result>, find: () => Promise<Result | undefined>) {
  const [busy, setBusy] = useState(false)
  const [unsure, setUnsure] = useState(false)
  const [error, setError] = useState<ApiError>()

  async function settle() {
    try {
      const result = await find()
      setUnsure(false)
      if (result === undefined) setError(new ApiError('network'))
      return result
    } catch (e) {
      if ((e as ApiError).code === 'network') setUnsure(true)
      else setError(e as ApiError)
    }
  }
  /** 済んだら結果を、済まなければ undefined を返す */
  async function run() {
    setBusy(true)
    setError(undefined)
    try {
      return unsure ? await settle() : await act()
    } catch (e) {
      if ((e as ApiError).code === 'network') return await settle()
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  // unexpected は、サーバーのどこで止まったか分からない
  return { run, busy, unsure, error, undone: !!error && error.code !== 'unexpected' }
}
