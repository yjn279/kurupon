// 手に取った品の案内。設計図の acts と touch から、印の形、場所、向き、言葉を決める
import * as T from 'three'
import { shownBox, type Toy } from '@/recipe/model'
import type { Recipe } from '../../server/recipe/format.ts'

type Kind = NonNullable<Recipe['acts']>[number]['do'] | NonNullable<Recipe['touch']> | 'shake'
/** 案内する操作1つ。act は仕掛けの番号 */
export type Step = { kind: Kind; act: number }
/** Guide に渡す印と言葉。座標は、手に取った品の枠を幅390にした値 */
export type Mark = {
  mark: string
  move: string
  origin: [x: number, y: number]
  words: string
  at: [x: number, y: number]
}

const WORDS: Record<Kind, string> = {
  swing: 'タップでゆれる',
  rock: 'タップでゆれる',
  squish: 'おしこむ',
  press: 'おしこむ',
  spin: 'タップでまわる',
  open: 'タップであける',
  swap: 'タップでかわる',
  light: 'タップでひかる',
  flash: 'タップでひかる',
  hop: 'タップではねる',
  shake: 'ふるとゆれる',
}

/** 案内する順。shakes は、端末を振れる */
export function stepsOf({ acts, touch }: Recipe, shakes: boolean): Step[] {
  if (!acts) return touch ? [{ kind: touch, act: 0 }] : []
  const steps: Step[] = acts.map(({ do: kind }, act) => ({ kind, act }))
  const swing = acts.findIndex(({ do: kind }) => kind === 'swing')
  if (shakes && swing >= 0) steps.push({ kind: 'shake', act: swing })
  return steps
}

type Point = [x: number, y: number]
const point = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`
const polar = ([x, y]: Point, radius: number, degree: number): Point => [
  x + radius * Math.cos((degree * Math.PI) / 180),
  y + radius * Math.sin((degree * Math.PI) / 180),
]
const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value))
/** tip を先にして、degree の向きを指す矢じり */
const head = (tip: Point, degree: number) =>
  `M${point(polar(tip, 14, degree + 140))}L${point(tip)}L${point(polar(tip, 14, degree - 140))}`
const line = (from: Point, to: Point) =>
  `M${point(from)}L${point(to)}${head(to, (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI)}`
const circle = ([x, y]: Point, r: number) => `M${point([x - r, y])}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

/** いまの姿で、仕掛けの部分が写る範囲。仕掛けの組が無ければ、品の全体 */
function frameOf(toy: Toy, { kind, act }: Step, project: (at: T.Vector3) => Point) {
  toy.object.updateMatrixWorld(true)
  const parts = kind === 'press' ? (toy.live.push ?? []) : toy.joints.filter(({ userData }) => userData.act === act)
  const box = new T.Box3()
  for (const part of parts) if (part.visible) box.union(shownBox(part))
  if (box.isEmpty()) box.union(shownBox(toy.object))
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    project(
      new T.Vector3(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      ),
    ),
  )
  const xs = corners.map(([x]) => x)
  const ys = corners.map(([, y]) => y)
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const center = project(box.getCenter(new T.Vector3()))
  return { center, top, bottom, width: right - left, height: bottom - top }
}

/**
 * step の印と言葉。canvas は品を描いている場所で、その親が手に取った品の枠。
 * values は仕掛けごとの今の値で、測った後の姿もこれに戻す
 */
export function markOf(
  toy: Toy & { point: (at: T.Vector3) => T.Vector3 },
  step: Step,
  canvas: HTMLCanvasElement,
  values: number[],
): Mark {
  const unit = 390 / canvas.parentElement!.clientWidth
  const project = (at: T.Vector3): Point => {
    const { x, y } = toy.point(at)
    return [
      (canvas.offsetLeft + ((x + 1) / 2) * canvas.offsetWidth) * unit,
      (canvas.offsetTop + ((1 - y) / 2) * canvas.offsetHeight) * unit,
    ]
  }
  const { kind, act } = step
  /** 仕掛けを value の姿にして測り、元に戻す */
  const posed = (value: number) => {
    toy.move(act, value)
    const frame = frameOf(toy, step, project)
    toy.move(act, values[act])
    return frame
  }
  // 入れ替わりは、代わりに現れる組の場所を指す
  const part = kind === 'swap' ? posed(1) : frameOf(toy, step, project)
  const { top, bottom, width, height } = part
  const x = between(60, part.center[0], 330)
  const y = between(60, part.center[1], 330)
  const across = between(34, width / 2, 60)
  const round = between(30, Math.max(width, height) / 2, 70)

  let mark: string
  let move: string
  let origin: Point = [x, y]
  switch (kind) {
    case 'swing':
    case 'rock': {
      // 弧は部分の上寄りに重ねる。細く高い部分でも、印を触れば部分に届く
      const crest = between(40, top + between(8, height / 4, 48), 300)
      const left: Point = [x - across, crest + 20]
      const right: Point = [x + across, crest + 20]
      mark = `M${point(left)}Q${point([x, crest - 20])} ${point(right)}${head(left, 145)}${head(right, 35)}`
      move = 'rotate(9deg)'
      origin = [x, crest + 90]
      break
    }
    case 'squish':
    case 'press':
      mark =
        circle([x, y], 7) +
        circle([x, y], 18) +
        [-90, 30, 150].map((degree) => line(polar([x, y], 56, degree), polar([x, y], 30, degree))).join('')
      move = 'scale(.86)'
      break
    case 'spin':
      mark = `M${point(polar([x, y], round, -60))}A${round} ${round} 0 1 1 ${point(polar([x, y], round, -130))}${head(polar([x, y], round, -130), -40)}`
      move = 'rotate(30deg)'
      break
    case 'open': {
      const to = posed(values[act] < 0.5 ? 1 : 0).center
      const far = Math.hypot(to[0] - part.center[0], to[1] - part.center[1])
      const [dx, dy] = far < 2 ? [0, -1] : [(to[0] - part.center[0]) / far, (to[1] - part.center[1]) / far]
      const end: Point = [between(20, x + 44 * dx, 370), between(20, y + 44 * dy, 370)]
      const start: Point = [x - 20 * dx, y - 20 * dy]
      mark = line(start, end)
      move = `translate(${(10 * dx).toFixed(1)}px,${(10 * dy).toFixed(1)}px)`
      break
    }
    case 'swap':
    case 'light':
    case 'flash':
      mark = Array.from({ length: 10 }, (_, i) => circle(polar([x, y], round, i * 36), 2)).join('')
      move = 'scale(1.14)'
      break
    case 'hop': {
      const foot = between(70, top + 12, 300)
      mark = line([x, foot], [x, foot - 52])
      move = 'translate(0px,-12px)'
      break
    }
    case 'shake': {
      // 端末の形と、左右に揺れる線
      mark =
        `M${point([x - 17, y - 22])}q0 -8 8 -8h18q8 0 8 8v44q0 8 -8 8h-18q-8 0 -8 -8ZM${point([x - 5, y + 20])}h10` +
        [-1, 1]
          .map(
            (side) =>
              `M${point([x + 28 * side, y - 16])}q${10 * side} 16 0 32M${point([x + 41 * side, y - 24])}q${14 * side} 24 0 48`,
          )
          .join('')
      move = 'rotate(16deg)'
    }
  }
  // 言葉は、品に重ならないように、品の下
  const under = frameOf(toy, { kind: 'rock', act: -1 }, project).bottom + 6
  return { mark, move, origin, words: WORDS[kind], at: [195, Math.min(under, 355)] }
}
