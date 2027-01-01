import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { AppState } from 'react-native'
import type { ApiError } from '@/lib'
import { useScene } from './scene'

/** 画面を開くたびに取り直す。一度見えた物は、取り直せなくても残す */
export function useLoaded<Data>(read: () => Promise<Data>) {
  const [data, setData] = useState<Data>()
  const [notice, setNotice] = useState<ApiError>()
  /** 立体や絵を描けなかった */
  const [broken, setBroken] = useState<ApiError>()
  const latest = useRef(read)
  latest.current = read
  /** 何番目の読み込みか。後から始めた読み込みがあれば、先の返事は出さない */
  const turn = useRef(0)
  /** 読んだ物を返す。読めなければ undefined。後の読み込みに追い越されて読めなかった時は null */
  const load = useCallback(async () => {
    const mine = ++turn.current
    setBroken(undefined)
    setNotice(undefined)
    try {
      const next = await latest.current()
      if (mine === turn.current) setData(next)
      return next
    } catch (e) {
      if (mine !== turn.current) return null
      setNotice(e as ApiError)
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
