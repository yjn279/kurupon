import { useIsFocused } from 'expo-router'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { AppState, Platform } from 'react-native'
import { SensorType, useAnimatedReaction, useAnimatedSensor } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { LEVEL, shaker, tiltFrom, tilted, type Gravity, type TiltHandle } from '@/recipe/tilt'
import { useReduceMotion } from './scene'

/** 重力を読み、傾きが目に見えて変わった時と、振った時に品へ伝える。読み始めた時の持ち方が、傾き0 */
function Sensor({ to }: { to: RefObject<TiltHandle | null> }) {
  // 重力は許可を求めずに読める。取れない端末では、値が0のまま変わらない
  const { sensor } = useAnimatedSensor(SensorType.GRAVITY, { interval: 50 })
  const start = useRef<Gravity>(null)
  const sent = useRef(LEVEL)
  const reading = useRef(true)
  const [shaken] = useState(shaker)
  /** 傾きが読めることを、品へ伝えた */
  const told = useRef(false)

  function read(now: Gravity) {
    if (!reading.current || !(now.x || now.y || now.z)) return
    start.current ??= now
    const next = tiltFrom(now, start.current)
    // 品を描く画面の用意ができるまで、呼び出しは無い
    const handle = to.current
    if (!handle?.tilt) return
    if (!told.current) {
      told.current = true
      handle.sensing()
    }
    if (shaken(now, Date.now())) handle.shake()
    if (!tilted(sent.current, next)) return
    sent.current = next
    handle.tilt(next.x, next.y)
  }
  // 最初に届くのは、読み始める前に残っていた値なので使わない
  useAnimatedReaction(
    () => sensor.value,
    (now, before) => {
      if (before) scheduleOnRN(read, now)
    },
  )

  useEffect(() => {
    reading.current = true
    return () => {
      reading.current = false
      to.current?.tilt?.(0, 0)
    }
  }, [])
  return null
}

function useAwake() {
  const [awake, setAwake] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setAwake(state === 'active'))
    return () => subscription.remove()
  }, [])
  return awake
}

/**
 * 中の 3D の画面の品を、端末の傾きと振りで動かす。渡す ref を、その画面に付ける。
 * when が真で、この画面とアプリが手前にある間だけ読む。Web と「視差効果を減らす」では読まない
 */
export function Tilted({
  when = true,
  children,
}: {
  when?: boolean
  children: (ref: RefObject<TiltHandle | null>) => ReactNode
}) {
  const ref = useRef<TiltHandle>(null)
  const focused = useIsFocused()
  const awake = useAwake()
  const still = useReduceMotion()
  return (
    <>
      {children(ref)}
      {Platform.OS !== 'web' && when && focused && awake && !still && <Sensor to={ref} />}
    </>
  )
}
