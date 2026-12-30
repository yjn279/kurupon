import { useState } from 'react'
import { ApiError } from '@/lib'

/**
 * サーバーを1度だけ変える操作。返事だけが届かないことがあるので、そのときは find でサーバーを見て成否を決める。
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
    } catch {
      setUnsure(true)
    }
  }
  /** 済んだら結果を、済まなければ undefined を返す */
  async function run() {
    setBusy(true)
    setError(undefined)
    try {
      return unsure ? await settle() : await act()
    } catch (e) {
      const { code } = e as ApiError
      if (code === 'network' || code === 'unexpected') return await settle()
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  return { run, busy, unsure, error }
}
