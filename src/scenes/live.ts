import type { DOMProps } from 'expo/dom'
import { useEffect, useRef, type PointerEvent } from 'react'
import type { Model, Toy } from '@/recipe/model'
import { getStudio, stumbled } from '@/recipe/photos'
import { drawable, Lost, watchDrawing, type View } from '@/recipe/studio'
import type { Feedback } from '@/ui/scene'
import { motion } from '@/ui/theme'
import { play, unlock, type Sound } from './sound'

export type Common = {
  /** 描く仕組みの指紋 */
  drawing: string
  fontScale: number
  reduceMotion: boolean
  height: number
  onError: (message: string) => Promise<void>
  onHaptic: (kind: Feedback) => Promise<void>
  dom?: DOMProps
}

/** 動かしている間の1辺の画素の数。描く速さに余裕がある間は、ここから増やす */
const MOVING = 420

/** 撮影台を静止画と共用するので、いまの1枚を手元に残す。手に取って回す品は toy にも渡す */
export function mount<M extends Model>(canvas: HTMLCanvasElement, model: M, view: View, toy: Toy | null = null) {
  Object.assign(canvas.style, { inset: '', width: '', height: '' })
  const studio = getStudio()
  const frame = studio.frame(
    model,
    Math.min(1000, Math.round(canvas.getBoundingClientRect().width * devicePixelRatio)),
    view,
    toy,
  )
  const { size, room } = frame
  if (toy) {
    // 品の大きさはそのままで、描く範囲を広げた分だけ、置き場所からはみ出させる
    const side = `${100 * room}%`
    Object.assign(canvas.style, { inset: `${-50 * (room - 1)}%`, width: side, height: side })
  }
  const least = Math.min(size, Math.round(MOVING * room))
  let moving = least
  let next = 0
  let timing = false
  let cover: HTMLCanvasElement | null = null
  function copy(image: HTMLCanvasElement, target: HTMLCanvasElement, pixels: number) {
    // 描画が止まっている間の1枚は白いので、前の絵を残す
    if (studio.lost()) return
    if (target.width !== pixels || target.height !== pixels) target.width = target.height = pixels
    const context = target.getContext('2d')!
    context.clearRect(0, 0, pixels, pixels)
    context.drawImage(image, 0, 0)
  }
  function paint(passes: number, pixels: number) {
    copy(frame.draw(passes, pixels), canvas, pixels)
    if (!cover) return
    frame.half(true)
    copy(frame.draw(passes, pixels), cover, pixels)
    frame.half(false)
  }
  /** 描いた後の、画面の更新1回にかかった時間で画素の数を決める */
  function time() {
    if (timing) return
    timing = true
    requestAnimationFrame((from) =>
      requestAnimationFrame((to) => {
        timing = false
        if (to - from < 18) moving = Math.min(size, Math.round(moving * 1.12))
        else if (to - from > 24) moving = Math.min(size, Math.max(least, Math.round(moving * 0.8)))
      }),
    )
  }
  /** quick が真なら動かしている間の1枚。画面の更新1回に1枚だけ描く */
  function draw(quick = false) {
    if (!quick) {
      cancelAnimationFrame(next)
      next = 0
      paint(3, size)
    } else {
      next ||= requestAnimationFrame(() => {
        next = 0
        paint(1, moving)
        time()
      })
    }
  }
  // 描画が止まると、手元の1枚も消えることがある。戻ったら描き直す
  const unwatch = watchDrawing((failure) => {
    if (!failure) draw()
  })
  return {
    model,
    draw,
    turn: frame.turn,
    ray: frame.ray,
    point: frame.point,
    /** 手前の側だけを、重ねて置く別の場所にも描く。間に挟んだ物は、中にあるように見える */
    wrap(front: HTMLCanvasElement | null) {
      cover = front
    },
    dispose() {
      unwatch()
      cancelAnimationFrame(next)
      frame.dispose()
      model.dispose()
    },
  }
}

type Mounted = ReturnType<typeof mount>

/** カプセルが上下に割れていく途中。t は 0 から 1。すき間が品より広くなったら、手前の側を消して、品を殻の手前へ出す */
export function split({ model, draw, wrap }: Mounted, shell: HTMLCanvasElement, front: HTMLCanvasElement, t: number) {
  if (t * motion.split >= motion.peek) {
    front.style.visibility = 'hidden'
    wrap(null)
  }
  // はじけるように離れる。上下の縁が画面から切れないように、開きながら奥へ引く
  const gap = 1 - (1 - t) ** 2
  // 殻が床から浮くにつれ、接していた所の影も消える
  model.object.position.y = gap * 30
  for (const [half, side, rise] of [
    [model.live.lid[0], 1, 21],
    [model.live.base[0], -1, -75],
  ] as const) {
    half.position.copy(half.userData.home)
    half.position.x += side * gap * 36
    half.position.y += rise * gap
    half.position.z -= gap * 36
    half.scale.setScalar(1 - gap)
  }
  if (t < 1) draw(true)
  else shell.style.visibility = 'hidden'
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
  // 操作の途中で部品が消えると、離したことは部品ではなく、文書に lostpointercapture で届く
  const kinds = ['pointerup', 'pointercancel', 'lostpointercapture'] as const
  const finish = (e: globalThis.PointerEvent) => {
    if (e.pointerId !== pointerId) return
    target.onpointermove = null
    for (const kind of kinds) document.removeEventListener(kind, finish)
    end(e.type !== 'pointerup')
  }
  for (const kind of kinds) document.addEventListener(kind, finish)
}

/** 動作が止まったら次の描画を予約しない */
export function useLive(props: Common) {
  const latest = useRef(props)
  latest.current = props
  const request = useRef(0)
  const buzzes = useRef(new Set<ReturnType<typeof setTimeout>>())
  function stop() {
    cancelAnimationFrame(request.current)
  }
  useEffect(
    () =>
      watchDrawing((failure) => {
        if (failure) fail(failure)
      }),
    [],
  )
  useEffect(
    () => () => {
      stop()
      buzzes.current.forEach(clearTimeout)
    },
    [],
  )
  const report = (error: unknown) => void latest.current.onError(String(error))
  function fail(error: unknown) {
    // 撮影台を作る前に、描画が止まっていた。戻ったら、読み込み直して作る
    if (error instanceof Lost) return void drawable().then(() => location.reload(), report)
    // 描画が止まっている間の失敗は、画面に出さない。戻れば読み込み直して続けられる
    if (stumbled()) return console.error(error)
    report(error)
  }
  /** 時計で進め、遅れた分のコマは飛ばす。done は終わるはずだった時刻を受け取り、続きの動きの from に渡せる */
  function run(duration: number, update: (t: number) => void, done: (end: number) => void, from: number) {
    stop()
    const end = from + duration
    function tick() {
      const now = performance.now()
      try {
        update(now < end ? clamp((now - from) / duration) : 1)
        if (now < end) request.current = requestAnimationFrame(tick)
        else done(end)
      } catch (error) {
        fail(error)
      }
    }
    request.current = requestAnimationFrame(tick)
  }
  /** 動き。動きを減らす設定では、終わりの姿へ短く切り替える */
  function animate(
    duration: number,
    update: (t: number) => void,
    done: (end: number) => void = () => {},
    from = performance.now(),
  ) {
    if (!latest.current.reduceMotion) run(duration, update, done, from)
    else run(Math.min(duration, motion.quick), (t) => t === 1 && update(1), done, from)
  }
  /** 間。動きを減らす設定でも、長さは変わらない */
  function wait(duration: number, done: (end: number) => void, from = performance.now()) {
    run(duration, () => {}, done, from)
  }
  /** 振動と音を、after ミリ秒後に鳴らす。sound が null なら振動だけ */
  function feel(kind: Feedback, sound: Sound | null = kind, after = 0) {
    if (sound) play(sound, after)
    const buzz = () => void latest.current.onHaptic(kind).catch(fail)
    if (after <= 0) return buzz()
    const timer = setTimeout(() => {
      buzzes.current.delete(timer)
      buzz()
    }, after)
    buzzes.current.add(timer)
  }
  /** 部品のいちばん外に付ける。iPhone は、触れたときか離したときに用意しないと音が鳴らない */
  const touched = { onPointerDownCapture: unlock, onPointerUpCapture: unlock }
  return { stop, animate, wait, fail, feel, play, touched }
}
