import type { DOMProps } from 'expo/dom'
import { useEffect, useRef, type PointerEvent } from 'react'
import type { Model } from '@/recipe/model'
import { getStudio } from '@/recipe/photos'
import type { View } from '@/recipe/studio'
import type { Feedback } from '@/ui/scene'
import { motion } from '@/ui/theme'
import { createSound } from './sound'

export type Common = {
  fontScale: number
  reduceMotion: boolean
  height: number
  onError: (message: string) => Promise<void>
  onHaptic: (kind: Feedback) => Promise<void>
  dom?: DOMProps
}

/** 撮影台を静止画と共用するので、いまの1枚を手元に残す */
export function mount<M extends Model>(canvas: HTMLCanvasElement, model: M, view: View) {
  const size = Math.min(1000, Math.round(canvas.getBoundingClientRect().width * devicePixelRatio))
  const frame = getStudio().frame(model, size, view)
  const context = canvas.getContext('2d')!
  function draw(moving = false) {
    const pixels = moving ? Math.min(420, size) : size
    const image = frame.draw(moving ? 1 : 3, pixels)
    if (canvas.width !== pixels || canvas.height !== pixels) canvas.width = canvas.height = pixels
    context.clearRect(0, 0, pixels, pixels)
    context.drawImage(image, 0, 0)
  }
  return {
    model,
    draw,
    turn: frame.turn,
    dispose() {
      frame.dispose()
      model.dispose()
    },
  }
}

export const ease = (t: number) => t * t * (3 - 2 * t)
export const clamp = (x: number) => Math.max(0, Math.min(1, x))

/** 操作は指を1本だけ受け付け、部品の外でも離すまで追う */
export function drag(event: PointerEvent, move: (dx: number, dy: number) => void, end: (cancelled: boolean) => void) {
  const { pointerId, clientX, clientY, currentTarget: element } = event
  const target = element as HTMLElement
  target.setPointerCapture(pointerId)
  target.onpointermove = (e) => {
    if (e.pointerId === pointerId) move(e.clientX - clientX, e.clientY - clientY)
  }
  target.onpointerup = target.onpointercancel = (e) => {
    if (e.pointerId !== pointerId) return
    target.onpointermove = target.onpointerup = target.onpointercancel = null
    end(e.type === 'pointercancel')
  }
}

/** 動作が止まったら次の描画を予約しない */
export function useLive(props: Common) {
  const latest = useRef(props)
  latest.current = props
  const audio = useRef<ReturnType<typeof createSound> | null>(null)
  const request = useRef(0)
  function stop() {
    cancelAnimationFrame(request.current)
  }
  useEffect(() => {
    audio.current = createSound()
    return () => {
      stop()
      void audio.current?.close()
      audio.current = null
    }
  }, [])
  function fail(error: unknown) {
    void latest.current.onError(String(error))
  }
  function animate(duration: number, update: (t: number) => void, done?: () => void) {
    stop()
    const short = latest.current.reduceMotion
    const start = performance.now()
    function tick(now: number) {
      const t = duration <= 0 ? 1 : clamp((now - start) / (short ? motion.quick : duration))
      try {
        if (!short || t === 1) update(t)
        if (t < 1) request.current = requestAnimationFrame(tick)
        else done?.()
      } catch (error) {
        fail(error)
      }
    }
    request.current = requestAnimationFrame(tick)
  }
  function feel(kind: Feedback, sound: Parameters<ReturnType<typeof createSound>['play']>[0] = kind) {
    audio.current?.play(sound)
    void latest.current.onHaptic(kind).catch(fail)
  }
  return {
    stop,
    animate,
    fail,
    feel,
    unlock: () => void audio.current?.unlock()?.catch(fail),
    roll: () => audio.current?.play('roll'),
  }
}
