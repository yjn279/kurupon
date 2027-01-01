import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import type { ApiError } from '@/lib'
import { useScene } from './scene'

/** 最初の読み込みを待っている、見えている画面の数 */
let waiting = 0
const watchers = new Set<() => void>()
function count(by: number) {
  waiting += by
  watchers.forEach((update) => update())
}

/** 見えている画面が、最初の読み込みを待っている間を知らせる */
export function useWaiting(on: boolean) {
  useFocusEffect(
    useCallback(() => {
      if (!on) return
      count(1)
      return () => count(-1)
    }, [on]),
  )
}

/** どれかの画面が待っているか */
export const useAnyWaiting = () =>
  useSyncExternalStore(
    (update) => {
      watchers.add(update)
      return () => watchers.delete(update)
    },
    () => waiting > 0,
  )

/** 画面を開くたびに取り直す。一度見えた物は、取り直せなくても残す。最新の読み込みが失敗したら、出ている物を onFail に渡す */
export function useLoaded<Data>(read: () => Promise<Data>, onFail?: (shown: Data | undefined) => void) {
  const [data, setData] = useState<Data>()
  const [notice, setNotice] = useState<ApiError>()
  /** 立体や絵を描けなかった */
  const [broken, setBroken] = useState<ApiError>()
  const latest = useRef({ read, onFail, data })
  latest.current = { read, onFail, data }
  /** 何番目の読み込みか。後から始めた読み込みがあれば、先の返事は出さない */
  const turn = useRef(0)
  /** 読んだ物を返す。読めなければ undefined */
  const load = useCallback(async () => {
    const mine = ++turn.current
    setBroken(undefined)
    setNotice(undefined)
    try {
      const next = await latest.current.read()
      if (mine === turn.current) setData(next)
      return next
    } catch (e) {
      if (mine !== turn.current) return
      setNotice(e as ApiError)
      latest.current.onFail?.(latest.current.data)
    }
  }, [])
  useFocusEffect(
    useCallback(() => {
      void load()
      const awake = AppState.addEventListener('change', (state) => {
        if (state === 'active') void load()
      })
      return () => awake.remove()
    }, [load]),
  )
  useWaiting(data === undefined && !notice && !broken)
  return {
    data,
    setData,
    load,
    scene: useScene(setBroken),
    /** 画面を出せない理由 */
    trouble: broken ?? (data === undefined ? notice : undefined),
    /** 画面を残したまま、下で伝えること */
    notice,
    setNotice,
  }
}
