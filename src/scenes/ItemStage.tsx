'use dom'

import { useDOMImperativeHandle } from 'expo/dom'
import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type Ref } from 'react'
import { buildCapsule, buildCoin, CAPSULE_VIEW, COIN_VIEW } from '@/recipe/machine'
import { buildToy, CURVES, pick, spot, type Toy, type Touch } from '@/recipe/model'
import { LEAN, TOY_VIEW } from '@/recipe/studio'
import { LEVEL, leanOf, swayed, type TiltHandle } from '@/recipe/tilt'
import { capsuleNote } from '@/ui/messages'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space, stageCss } from '@/ui/theme'
import { Guide } from './Guide'
import { markOf, stepsOf, type Mark, type Step } from './itemGuide'
import { clamp, drag, ease, mount, split, useLive, type Common } from './live'
import { Pull } from './Pull'

/** 受け口の玉の中心と直径。画面の左上からの長さ */
export type Origin = { x: number; y: number; size: number }

type Props = Common & {
  /** 端末の傾きと振りを受け取る。品を手に取る画面は、この部品が1つだけ持つ */
  ref?: Ref<TiltHandle>
  capsuleColor: string | null
  item: SceneItem | null
  /** ほかのカプセルから出てくる。title と lead は出てくるまでの上下の言葉、children は品の後ろに置くカプセル */
  making: boolean
  onBorn?: () => Promise<void>
  title?: ReactNode
  lead?: ReactNode
  children?: ReactNode
  secret?: boolean
  /** 開ける通信に失敗した回数。増えたら、カプセルを閉じたまま、もう一度を待つ */
  failures?: number
  /** 機械の画面に重ねるときだけ渡す。null の間は隠し、値が入ると、その場所から手元へ来る */
  origin?: Origin | null
  onTwisted: () => Promise<void>
  /** 開いた品の下に置く、次の硬貨の行き先 */
  onAgain?: () => Promise<void>
  /** 開いた品を下へ引いて、しまう。pullWords は、その行き先の言葉 */
  onPull?: () => Promise<void>
  pullWords?: string
  /** 名前と、下に添える言葉を、タップしてなおす */
  onName?: () => Promise<void>
  onWords?: () => Promise<void>
}
/** 傾きが止まってから、きれいな1枚を描くまでの時間（ミリ秒） */
const REST = 250
/** 指1px で回す角度と、勢いが止まったとみなす速さ（度、ミリ秒あたりの度） */
const TURN = 0.72
const SLOW = 0.02
/** 指の当たりの半径 */
const FINGER = 22
/** これより指が動かなければ、タップ */
const TAP = 5
/** 次の硬貨を、これだけ上へはじけば進む */
const FLICK = 30
/** 品の案内が、薄れ始めるまで */
const LINGER = 6000
/** 仕掛けの場所を知らせる、小さな動きの大きさ。swap は替わった姿を一瞬見せる */
const HINT = { swing: 0.45, open: 0.3, spin: 1 / 24, squish: 0.55, swap: 1, light: 0.7 }
/** へこむ仕掛けで、指の所のほかに全体もつぶす割合 */
const SQUEEZE = 0.45

const css =
  stageCss +
  `
/* 品は、枠の外の名前やボタンの所まで動いても切れない。全部が入りきらない大きな文字のときだけ、画面ごと送る */
/* 低い画面では、上下の言葉が収まるように、中の絵を小さくする */
.play.held { position:relative; display:grid; grid-template:minmax(min-content,1fr) minmax(140px, min(100vw, 440px)) auto / 100%; justify-items:center; overflow:hidden auto }
.play.hand { position:absolute; inset:0 }
.held .foot { position:relative; background:none }
.play .question { max-width:480px; display:flex; flex-direction:column; justify-content:center; min-height:2.6em; padding:${space.small}px ${space.side}px; font-weight:700; line-height:1.3 }
.question > span { animation:appear ${motion.appear}ms }
.play .rare { display:block; color:${color.press}; margin-bottom:${space.small}px; font-size:.55em }
.play .inHand { height:100%; aspect-ratio:1; position:relative; transition:translate ${motion.rise}ms }
.inHand canvas { will-change:transform }
.inHand .grasp { inset:7%; border-radius:50% }
.inHand .grasp.whole { inset:-20% 0 0; border-radius:0 }
.play .aside { display:flex; flex-direction:column; align-items:center; justify-content:flex-end; min-height:${size.button + space.large}px; padding:0 ${space.side}px }
.play .explain { padding-bottom:${space.large}px; word-break:keep-all; overflow-wrap:anywhere; animation:appear ${motion.appear}ms }
.hand .question > span, .hand .explain { animation-delay:${motion.quick}ms; animation-fill-mode:backwards }
.play .next { position:relative; grid-column:3; justify-self:center; align-self:start; display:flex; flex-direction:column; align-items:center; line-height:1.2 }
.next i { width:9px; height:9px; margin:3px 0 4px; border-left:3px solid ${color.free}; border-top:3px solid ${color.free}; rotate:45deg }
.next div { position:relative; width:64px; height:64px }
.next canvas { will-change:transform }
.next span { white-space:nowrap }
/* タップしてなおす文字。品を回す範囲より手前に置く */
.play button.rewrite { position:relative; z-index:1; padding:0 ${space.small}px; color:inherit; font:inherit; letter-spacing:inherit; line-height:inherit; text-decoration:underline 2px ${color.press}; text-underline-offset:.3em }
/* 次の硬貨と、下へ引く所を置く帯。閉じている間も同じ高さにして、カプセルの位置を変えない */
.play .band { height:116px; width:100%; display:grid; grid-template-columns:minmax(64px,1fr) minmax(0,auto) minmax(64px,1fr); align-items:end }
.band .pull { grid-column:2 }
/* 次の硬貨が無ければ、引く所に横いっぱいを使う */
.play .band.alone { height:64px; grid-template-columns:100% }
.band.alone .pull { grid-column:1 }
.play .foot:has(.band) .aside { min-height:2.8em; justify-content:center }
`

export default function ItemStage(props: Props) {
  const { item, capsuleColor, reduceMotion, fontScale, secret, making, origin, failures = 0 } = props
  const { stop, animate, wait, feel, play, fail, touched } = useLive(props)
  /** 仕掛けの動き。品を回す動きと同時に進む */
  const moving = useLive(props)
  const latest = useRef(props)
  latest.current = props
  const hand = useRef<HTMLDivElement>(null)
  const shell = useRef<HTMLCanvasElement>(null)
  const shade = useRef<HTMLCanvasElement>(null)
  const prize = useRef<HTMLCanvasElement>(null)
  /** カプセルの手前の側。開くまで、品はこの後ろに隠れる */
  const front = useRef<HTMLCanvasElement>(null)
  const capsule = useRef<ReturnType<typeof mount> | null>(null)
  /** 手元の品。recipe は組み立てた時の設計図で、次の品に替わる描き直しの後も、動きの途中はこれを読む */
  const toy = useRef<(ReturnType<typeof mount<Toy>> & { recipe: SceneItem['recipe'] }) | null>(null)
  /** シークレットの影。描画が止まって戻った時に描き直せるように、品と一緒に持つ */
  const dark = useRef<ReturnType<typeof mount> | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  /** 閉じている、ためている、シークレットの影だけが見えている、開いた */
  const [scene, setScene] = useState<'closed' | 'hush' | 'shade' | 'open'>(capsuleColor ? 'closed' : 'hush')
  const direction = useRef({ ...TOY_VIEW })
  /** 三角がそろうまでの進み具合と、回している側 */
  const twisted = useRef(0)
  const half = useRef<'lid' | 'base'>('lid')
  /** 押せる品の、沈んだ割合と、指を置いているか */
  const pressed = useRef({ depth: 0, held: false })
  /** 仕掛けごとの、動き終わった後の値。開いた、入れ替わったは 1 */
  const settled = useRef([0, 0])
  /** 仕掛けごとの、傾きを除いた今の値 */
  const values = useRef([0, 0])
  /** いま出している案内。leaving なら、薄れて消える */
  const [mark, setMark] = useState<(Mark & { id: string; leaving?: boolean }) | null>(null)
  /** 済んだ操作と、案内が時間で消えたか。round は、案内を出し直した回数 */
  const guide = useRef({ done: new Set<Step['kind'] | number>(), gone: false, round: 0 })
  /** 端末を振れる */
  const shakes = useRef(false)
  /** へこむ仕掛けの当たり所 */
  const dented = useRef<Touch>(null)
  /** へこむ仕掛けの音と振動を、指を置いた1回につき1度返したか */
  const squeezed = useRef(false)
  /** 場所を知らせる小さな動きを、待っているか動かしている間 */
  const hinting = useRef(false)
  /** このカプセルが、一度ひねれて見せたか */
  const shown = useRef(false)
  /** 傾きで、品の向きに足す角度と、揺れる部分の値 */
  const lean = useRef(leanOf(LEVEL))
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** 回しているのは、指か、離した後の勢いとボタンか */
  const turning = useRef<'hand' | 'coast' | null>(null)
  const locked = busy || !loaded || dragging
  const closed = scene === 'closed'
  const open = scene === 'open'

  const onShake = useRef(() => {})
  useDOMImperativeHandle<TiltHandle>(
    props.ref ?? null,
    () => ({
      tilt: (x: number, y: number) => tilt(x, y),
      sensing: () => void (shakes.current = true),
      shake: () => onShake.current(),
    }),
    [],
  )
  useEffect(() => () => clearTimeout(resting.current), [])

  useEffect(() => {
    if (!capsuleColor) return
    try {
      capsule.current = mount(shell.current!, buildCapsule(capsuleColor), CAPSULE_VIEW)
      capsule.current.draw()
      setLoaded(true)
    } catch (e) {
      fail(e)
    }
    return () => {
      capsule.current?.dispose()
      capsule.current = null
    }
  }, [capsuleColor])

  useEffect(() => {
    if (origin === undefined) return
    // 手元に届くまでは受け付けない。取り出すボタンの二度押しで、ひねり始めない
    setBusy(true)
    if (!origin) return
    wait(motion.take, () => setBusy(false))
    const rect = shell.current!.getBoundingClientRect()
    const x = origin.x - rect.left - rect.width / 2
    const y = origin.y - rect.top - rect.height / 2
    if (!reduceMotion)
      shell.current!.animate(
        [
          { transform: `translate(${x}px,${y}px) scale(${origin.size / (rect.width * CAPSULE_VIEW.zoom!)})` },
          { transform: 'scale(1.03)', offset: 0.8, easing: 'ease-out' },
          { transform: 'none' },
        ],
        { duration: motion.take, easing: 'cubic-bezier(.3,0,.2,1)' },
      )
    feel('soft', 'bounce', motion.take * 0.8)
  }, [origin])

  /** 進み具合 t まで、上は左へ、下は右へ回す。power はふたの浮き */
  function pose(t: number, power = 0) {
    const { model, draw } = capsule.current!
    const { lid, base } = model.live
    const part = half.current === 'lid' ? lid[0] : base[0]
    part.rotateY(((twisted.current - t) * (Math.PI * 22)) / 180)
    if (Math.floor(t * 4) > Math.floor(twisted.current * 4) && t < 1) feel('soft', 'creak')
    twisted.current = t
    const { position, userData } = lid[0]
    position.copy(userData.home)
    position.x += 0.7 * power
    position.y += 3 * power
    draw(true)
  }
  /** ひねり切る。ここで開けることが決まるので、通信も始める */
  function commit(from = performance.now()) {
    quiet()
    setBusy(true)
    const start = twisted.current
    const before = latest.current.failures
    void props.onTwisted().catch(fail)
    const click = (end: number) => {
      feel('tick', 'click')
      setScene('hush')
      wait(motion.click, (at) => strain(at, 0, before), end)
    }
    if (start === 1) click(from)
    else animate(Math.max(motion.quick, motion.twist * (1 - start)), (t) => pose(start + (1 - start) * ease(t)), click, from)
  }
  /** ため。こわばりを2回、シークレットは3回。品がまだ届かなければ、届くまで小さくこわばり続ける */
  function strain(from: number, times: number, before?: number) {
    const { item, secret, failures } = latest.current
    if (failures !== before) {
      capsule.current!.draw()
      setScene('closed')
      setBusy(false)
      return
    }
    if (item && times >= (secret ? 3 : 2)) {
      hush(from)
      return
    }
    const late = times >= 2 && !item
    const power = late ? 0.35 : 0.6 + 0.4 * times
    feel('soft', null)
    play('strain', 0, { speed: 1 + 0.12 * times, level: late ? 0.5 : 0.7 + 0.3 * times })
    const next = (end: number) => strain(end, late ? times : times + 1, before)
    const long = motion.strain * (late ? 2 : 1)
    if (reduceMotion) wait(long, next, from)
    else animate(long, (t) => pose(1, power * Math.sin(Math.PI * t)), next, from)
  }
  /** 開く直前の一拍。動きも音も止めて、その間に品を組み立てる */
  function hush(from: number) {
    const { item, secret } = latest.current
    pose(1)
    // 動きを減らす設定では、開く途中を見せない
    if (!reduceMotion) capsule.current!.wrap(front.current)
    capsule.current!.draw()
    wait(
      0,
      () => {
        set(item!)
        wait(secret ? motion.hushSecret : motion.hush, () => burst(!!secret), from)
      },
      from,
    )
  }
  /** 回した向きに傾きの分を足した、品を見る向き */
  function facing(): [yaw: number, pitch: number] {
    const { yaw, pitch } = direction.current
    return [yaw + lean.current.yaw, Math.max(-LEAN, Math.min(LEAN, pitch + lean.current.pitch))]
  }
  /** 仕掛けを value の姿にする。揺れる仕掛けは、傾きの分だけずれる */
  function put(i: number, value: number) {
    values.current[i] = value
    const { model, recipe } = toy.current!
    const kind = recipe.acts![i].do
    if (kind === 'squish') {
      if (dented.current) model.dent(dented.current.at, dented.current.normal, value)
      model.move(i, value * SQUEEZE)
    } else model.move(i, swayed(value, kind === 'swing' ? lean.current.sway : 0))
  }
  /** 仕掛け i を value の姿にして描く。still なら、指で回していなければ、きれいな1枚にする */
  function frame(i: number, value: number, still = false) {
    put(i, value)
    toy.current!.draw(!still || turning.current === 'hand')
  }
  /** 端末の傾きが変わった */
  function tilt(x: number, y: number) {
    lean.current = leanOf({ x, y })
    if (!toy.current) return
    toy.current.turn(...facing())
    toy.current.recipe.acts?.forEach((_, i) => put(i, values.current[i]))
    toy.current.draw(true)
    // 傾きが止まったら、きれいな1枚にする。指で回している間は描かない
    clearTimeout(resting.current)
    resting.current = setTimeout(() => {
      if (turning.current !== 'hand') toy.current?.draw()
    }, REST)
  }
  /** 品を、見せる前に組み立てて描いておく */
  function set(item: SceneItem) {
    direction.current = { ...TOY_VIEW }
    values.current = [0, 0]
    pressed.current = { depth: 0, held: false }
    settled.current = [0, 0]
    setMark(null)
    dented.current = null
    turning.current = null
    const place = (canvas: HTMLCanvasElement, silhouette: boolean) => {
      const model = buildToy(item.recipe, { silhouette })
      const placed = mount(canvas, model, TOY_VIEW, model)
      placed.turn(...facing())
      placed.draw()
      return placed
    }
    toy.current = Object.assign(place(prize.current!, item.silhouette), { recipe: item.recipe })
    if (latest.current.secret && capsuleColor) dark.current = place(shade.current!, true)
  }
  function discard() {
    toy.current?.dispose()
    dark.current?.dispose()
    toy.current = dark.current = null
  }
  /** ふくらんで現れる。すき間の奥に見えてから、手前へ飛び出す */
  function swell(target: HTMLCanvasElement) {
    if (reduceMotion) return
    target.animate(
      [
        { transform: 'scale(.34)' },
        { transform: 'scale(.4)', offset: motion.peek / motion.reveal, easing: 'cubic-bezier(.25,.5,.35,1)' },
        { transform: 'scale(1.035)', offset: 0.7, easing: 'ease-in-out' },
        { transform: 'scale(1)' },
      ],
      { duration: motion.reveal },
    )
  }
  function burst(rare: boolean) {
    const first = rare ? shade.current! : prize.current!
    feel('pop', 'open')
    if (rare) setScene('shade')
    const cover = front.current!
    first.style.visibility = 'visible'
    if (!reduceMotion) cover.style.visibility = 'visible'
    swell(first)
    animate(
      motion.split,
      (t) => split(capsule.current!, shell.current!, cover, t),
      (end) => {
        if (!rare) wait(motion.name - motion.split, show, end)
        else wait(motion.color - motion.split, reveal, end)
      },
    )
  }
  /** シークレットの影に、下から色が付く */
  function reveal() {
    feel('thud', 'secret')
    for (const at of [190, 360]) feel('soft', null, at)
    prize.current!.style.visibility = 'visible'
    if (!reduceMotion) {
      prize.current!.animate([{ clipPath: 'inset(100% 0 0)' }, { clipPath: 'inset(0)' }], {
        duration: motion.reveal,
        easing: 'ease-out',
      })
    }
    wait(motion.name, show)
  }
  function show() {
    setScene('open')
    setLoaded(true)
    setBusy(false)
    reguide()
  }
  /** 操作1つを、案内の上で区別する名前。揺れは、タップと振りで別に数える */
  const name = ({ kind, act }: Step) => (kind === 'shake' ? kind : act)
  /** まだの操作の案内を1つ出す。全部済んでいたら、出ている案内を消す */
  function aim() {
    const { done, gone, round } = guide.current
    const { recipe } = toy.current!
    const step = stepsOf(recipe, shakes.current).find((one) => !done.has(name(one)))
    if (!step) setMark((shown) => shown && { ...shown, leaving: true })
    else if (!gone)
      setMark({
        ...markOf({ ...toy.current!.model, point: toy.current!.point }, step, prize.current!, values.current),
        id: `${round} ${name(step)}`,
      })
  }
  /** 案内を、はじめから出し直す */
  function reguide() {
    const { round } = guide.current
    guide.current = { done: new Set(), gone: false, round: round + 1 }
    aim()
  }
  /** 案内していた操作をしたら、次へ移る */
  function did(kind: Step['kind'] | number) {
    guide.current.done.add(kind)
    guide.current.gone = false
    aim()
  }

  useEffect(() => {
    if (!item || capsuleColor) return
    try {
      set(item)
      prize.current!.style.visibility = 'visible'
      if (making) {
        feel('pop', 'open')
        swell(prize.current!)
        wait(motion.name, () => {
          show()
          void latest.current.onBorn?.().catch(fail)
        })
      } else show()
    } catch (e) {
      fail(e)
    }
    return () => {
      stop()
      moving.stop()
      hinting.current = false
      discard()
      setScene('hush')
    }
  }, [item?.id, capsuleColor])

  useEffect(() => {
    if (item || !toy.current || !capsule.current) return
    // 次のカプセルのために、閉じた姿へ戻す
    stop()
    moving.stop()
    hinting.current = false
    shown.current = false
    discard()
    capsule.current.model.object.position.y = 0
    const { lid, base } = capsule.current.model.live
    for (const part of [lid[0], base[0]]) {
      part.position.copy(part.userData.home)
      part.scale.setScalar(1)
    }
    pose(0)
    capsule.current.draw()
    for (const canvas of [shade.current!, prize.current!]) canvas.style.visibility = 'hidden'
    shell.current!.style.visibility = ''
    setScene('closed')
    setBusy(false)
  }, [item])

  // 閉じたカプセルが手元に来たら、上下が一度だけ少しひねれて戻る
  useEffect(() => {
    if (!closed || !loaded || busy || origin === null || failures || shown.current || reduceMotion) return
    shown.current = true
    hinting.current = true
    half.current = 'lid'
    moving.wait(motion.appear, () =>
      moving.animate(
        motion.touch,
        (t) => pose(0.24 * Math.sin(Math.PI * t)),
        () => {
          hinting.current = false
          capsule.current!.draw()
        },
      ),
    )
  }, [closed, loaded, busy, origin])

  // 品が出たら、仕掛けが一度だけ小さく動いて、場所を知らせる
  useEffect(() => {
    if (!open || !toy.current) return
    hinting.current = true
    moving.wait(motion.appear, hint)
  }, [open, item?.id])

  /** 仕掛けを小さく動かす。開いた、替わったは変えない。動きを減らす設定では、その姿を短く見せて戻す */
  function hint() {
    const { acts, touch } = toy.current!.recipe
    hinting.current = !!acts || touch === 'press'
    if (!hinting.current) return
    acts?.forEach(({ do: kind }, i) => {
      if (kind === 'squish') dented.current = spot(toy.current!.model, i, toy.current!.ray(0, 0).origin)
    })
    /** amount は 0 が今の姿、1 がいちばん知らせる姿。bounce は、戻りに弾みを付ける値 */
    const nudge = (amount: number, bounce: number, still: boolean) => {
      if (!acts) return sink(0.6 * amount)
      acts.forEach(({ do: kind }, i) => {
        const value = HINT[kind] * (kind === 'swing' || kind === 'squish' ? bounce : amount)
        // 開いた、替わった仕掛けは、動き終わった姿から戻す向きに動かす
        put(i, settled.current[i] ? 1 - value : value)
      })
      toy.current!.draw(!still || turning.current === 'hand')
    }
    const done = () => {
      hinting.current = false
      nudge(0, 0, true)
    }
    if (reduceMotion) {
      nudge(1, 1, false)
      moving.wait(motion.touch, done)
    } else moving.animate(motion.touch, (t) => (t < 1 ? nudge(Math.sin(Math.PI * t), CURVES.swing(t), false) : done()))
  }
  /** 場所を知らせる動きの途中なら、やめて元の姿にする */
  function quiet() {
    if (!hinting.current) return
    hinting.current = false
    moving.stop()
    if (!toy.current) {
      pose(0)
      capsule.current!.draw()
    } else if (toy.current.recipe.touch === 'press') sink(0)
    else {
      settle()
      toy.current.draw()
    }
  }
  /** 前の仕掛けの動きが途中なら、終わらせてから始める */
  function ready() {
    quiet()
    moving.stop()
    settle()
  }
  function twistByHand(e: PointerEvent) {
    if (locked || !e.isPrimary) return
    quiet()
    if (twisted.current === 1) {
      commit()
      return
    }
    setDragging(true)
    feel('soft')
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2
    const y = e.clientY - rect.top - rect.height / 2
    // 合わせ目は右下がり。その上をつまめば左へ、下をつまめば右へひねる
    half.current = y < 0.22 * x ? 'lid' : 'base'
    const way = half.current === 'lid' ? -1 : 1
    let done = false
    let moved = false
    const finish = () => {
      done = true
      setDragging(false)
      commit()
    }
    drag(
      e,
      (dx, dy) => {
        if (done || (!moved && Math.hypot(dx, dy) < TAP)) return
        moved = true
        const t = clamp((way * (dx + 0.22 * dy)) / (0.25 * rect.width))
        pose(t)
        // そろったら、指を離すのを待たない
        if (t === 1) finish()
      },
      (cancel) => {
        if (done) return
        const start = twisted.current
        // タップでも開く
        if (!cancel && (!moved || start >= 0.82)) {
          finish()
          return
        }
        setDragging(false)
        setBusy(true)
        animate(
          motion.appear,
          (t) => pose(start * (1 - ease(t))),
          () => {
            capsule.current!.draw()
            setBusy(false)
          },
        )
      },
    )
  }
  /** 横と縦に、度で回す */
  function rotate(dx: number, dy: number, still = false) {
    const view = direction.current
    view.yaw -= dx
    view.pitch = Math.max(-LEAN, Math.min(LEAN, view.pitch + dy))
    toy.current!.turn(...facing())
    toy.current!.draw(!still)
  }
  /** 反応の途中の姿。0.5 でいちばん大きく動き、0 と 1 で元に戻る。squash は着地でつぶれた割合 */
  function reactAt(progress: number, squash = 0, still = progress === 1) {
    const { model, draw } = toy.current!
    model.react(progress)
    settle()
    model.object.scale.set(1 + 0.5 * squash, 1 - squash, 1 + 0.5 * squash)
    draw(!still || turning.current === 'hand')
  }
  /** 仕掛けを、動き終わった姿にそろえる */
  function settle() {
    toy.current!.recipe.acts?.forEach((_, i) => put(i, settled.current[i]))
  }
  /** 仕掛け i を1回動かす。開いた物と替わった物は、もう一度で休みへ戻る */
  function work(i: number) {
    const kind = toy.current!.recipe.acts![i].do
    ready()
    const from = settled.current[i]
    if (kind === 'open' || kind === 'swap') settled.current[i] = 1 - from
    /** value の姿を短く見せて、休みへ戻す */
    const glimpse = (value: number, then?: () => void) => {
      frame(i, value)
      moving.wait(motion.touch / 2, () => {
        frame(i, 0, true)
        then?.()
      })
    }
    const run = (value: (t: number) => number, then?: () => void) =>
      moving.animate(motion.touch, (t) => frame(i, from ? 1 - value(t) : value(t), t === 1), then)
    switch (kind) {
      case 'swing': {
        feel('soft', 'bounce')
        const back = () => feel('soft', null)
        if (reduceMotion) glimpse(1 / 3, back)
        else run(CURVES.swing, back)
        break
      }
      case 'open':
        feel(from ? 'tick' : 'pop', from ? 'set' : 'click')
        run(CURVES.open)
        break
      case 'spin': {
        feel('tick', 'rim')
        if (reduceMotion) {
          glimpse(1 / 36)
          break
        }
        // 回りが遅くなるほど、音と振動の間が空く
        let passed = 0
        moving.animate(motion.turn, (t) => {
          const value = CURVES.spin(t)
          if (Math.floor(value * 6) > passed && t < 1) feel('tick', 'rim')
          passed = Math.floor(value * 6)
          frame(i, value, t === 1)
        })
        break
      }
      case 'swap':
        feel('pop')
        frame(i, 1 - from, true)
        break
      case 'light':
        feel('tick', 'press')
        // 光は、動きを減らす設定でも、光った姿を見せてから消す
        if (reduceMotion) glimpse(1)
        else run(CURVES.light)
    }
    did(i)
  }
  onShake.current = () => {
    if (!open || locked || turning.current) return
    const swing = toy.current?.recipe.acts?.findIndex(({ do: kind }) => kind === 'swing') ?? -1
    if (swing < 0) return
    guide.current.done.add('shake')
    work(swing)
  }
  /** 指を置いた所をへこませ、指を離すまで保つ。動きを減らす設定では、浅くへこむ */
  const deepest = reduceMotion ? 0.4 : 1
  function squeeze(touch: Touch) {
    ready()
    dented.current = touch
    squeezed.current = false
    moving.animate(
      motion.press,
      (t) => frame(touch.act, deepest * ease(t)),
      () => {
        squeezed.current = true
        feel('soft', 'squash')
      },
    )
  }
  /** へこみを戻す。tapped なら弾んで戻り、なぞり始めた時は黙って戻る */
  function lift(i: number, tapped: boolean) {
    moving.stop()
    const from = values.current[i]
    if (!tapped) {
      moving.animate(motion.rise, (t) => frame(i, from * (1 - ease(t)), t === 1))
      return
    }
    const rise = () => {
      feel('pop', 'bounce')
      if (reduceMotion) {
        frame(i, 0, true)
        return
      }
      // 行き過ぎてふくらみ、揺り返して止まる
      moving.animate(motion.touch, (t) => frame(i, deepest * CURVES.squish(0.3 + 0.7 * t), t === 1))
    }
    if (!squeezed.current) feel('soft', 'squash')
    // 沈みきる前に離したら、沈みきってから戻る
    if (from === deepest) rise()
    else moving.animate(motion.press, (t) => frame(i, from + (deepest - from) * ease(t)), rise)
  }
  /** 仕掛けの無い品は、全体が反応する。押せる品は、push と release */
  function react() {
    const { touch } = item!.recipe
    quiet()
    did(0)
    feel(touch === 'flash' ? 'pop' : 'soft')
    if (reduceMotion && touch !== 'flash') return
    let swings = 0
    animate(
      motion.touch,
      (t) => {
        reactAt(reduceMotion ? 0.5 : t)
        // 揺れて足元に戻るたびに、床が鳴る
        const passed = Math.floor(3.5 * t + 0.5)
        if (touch === 'rock' && passed > swings && t < 1) feel('soft')
        swings = passed
      },
      (end) => {
        if (reduceMotion) wait(motion.touch, () => reactAt(1), end)
        if (touch !== 'hop') return
        feel('pop', 'bounce')
        animate(motion.land, (t) => reactAt(1, 0.09 * Math.sin(Math.PI * t ** 0.6), t === 1), undefined, end)
      },
    )
  }
  /** 触れた瞬間に沈み始め、沈みきる所で音と振動を返す */
  function push() {
    const from = pressed.current.depth
    pressed.current = { held: true, depth: from }
    animate(
      motion.press,
      (t) => sink(from + (1 - from) * ease(t)),
      () => {
        feel('tick', 'press')
        if (!pressed.current.held) rise()
      },
    )
  }
  function sink(depth: number) {
    pressed.current.depth = depth
    reactAt(Math.asin(depth) / Math.PI, 0, depth === 0)
  }
  /** 離す。沈みきる前なら、沈みきってから戻る */
  function release() {
    pressed.current.held = false
    if (pressed.current.depth < 1) return
    feel('soft', 'tick')
    rise()
  }
  function rise() {
    const from = pressed.current.depth
    animate(motion.rise, (t) => sink(from * (1 - ease(t))))
  }
  function turnByHand(e: PointerEvent) {
    if (locked || !e.isPrimary) return
    if (turning.current) stop()
    turning.current = null
    setDragging(true)
    quiet()
    const { acts, touch } = item!.recipe
    const { left, top, width, height } = prize.current!.getBoundingClientRect()
    const { clientX, clientY } = e
    // 仕掛けの無い品は、全体を1つの仕掛けとみなして、品に触れたかを調べる
    const target = pick(toy.current!.model.object, acts ?? [{ do: 'swing' }], (x, y) =>
      toy.current!.ray((2 * (clientX + FINGER * x - left)) / width - 1, 1 - (2 * (clientY - FINGER * y - top)) / height),
    )
    const button = touch === 'press' && !!target
    if (button) push()
    const soft = target && acts?.[target.act].do === 'squish' ? target : null
    if (soft) squeeze(soft)
    let x = 0,
      y = 0,
      vx = 0,
      vy = 0,
      at = performance.now(),
      moved = false
    drag(
      e,
      (dx, dy) => {
        if (!moved && Math.hypot(dx, dy) < TAP) return
        if (!moved) setMark(null)
        // なぞり始めたら、押すのをやめて回す
        if (!moved && button) {
          pressed.current.held = false
          rise()
        }
        if (!moved && soft) lift(soft.act, false)
        moved = true
        turning.current = 'hand'
        const now = performance.now()
        const time = Math.max(4, now - at)
        vx += (((dx - x) * TURN) / time - vx) * 0.6
        vy += (((dy - y) * TURN) / time - vy) * 0.6
        rotate((dx - x) * TURN, (dy - y) * TURN)
        x = dx
        y = dy
        at = now
      },
      (cancel) => {
        setDragging(false)
        // 持ったまま、別の指で次の画面へ進んだ
        if (!toy.current) return
        if (!moved) {
          if (button) {
            release()
            did(0)
          } else if (soft) {
            lift(soft.act, !cancel)
            if (!cancel) did(soft.act)
          } else if (cancel) return
          else if (!target) {
            // 品の何もない所は、場所をもう一度知らせる
            ready()
            hint()
            reguide()
          } else if (acts) work(target.act)
          else react()
          return
        }
        const speed = Math.hypot(vx, vy)
        const time = motion.coast * Math.log(speed / SLOW)
        turning.current = null
        if (reduceMotion || cancel || performance.now() - at > 80 || !(time > 0)) {
          toy.current!.draw()
          aim()
          return
        }
        // 離したときの速さから始め、だんだん遅くする。強くはじくほど、長く回る
        turning.current = 'coast'
        reactAt(0)
        let last = 0
        animate(
          time,
          (t) => {
            const now = motion.coast * (1 - Math.exp((-t * time) / motion.coast))
            rotate(vx * (now - last), vy * (now - last), t === 1)
            last = now
          },
          aim,
        )
      },
    )
  }

  /** onEdit があれば、押してなおせる文字にする */
  const editable = (words: ReactNode, onEdit?: () => Promise<void>) =>
    onEdit ? (
      <button className="rewrite" onClick={() => void onEdit().catch(fail)}>
        {words}
      </button>
    ) : (
      words
    )
  const body = { fontSize: size.body * fontScale }
  const away = origin === null
  const heading = away ? '' : open ? item?.label : scene === 'shade' ? '？？？' : ''
  // 一度ひねったカプセルが閉じたままなら、開ける通信に失敗している
  const again = closed && failures > 0 && twisted.current === 1
  return (
    <div
      className={origin === undefined ? 'play held' : 'play held hand'}
      style={{ height: props.height, visibility: away ? 'hidden' : undefined }}
      {...touched}
    >
      <style>{css}</style>
      <div className="question" style={{ fontSize: `min(${size.reveal * fontScale}px, 12vw)` }}>
        {making && !open ? (
          props.title
        ) : (
          <span key={heading}>
            {open && secret && <span className="rare">シークレット</span>}
            {open ? editable(heading, props.onName) : heading}
          </span>
        )}
      </div>
      <div ref={hand} className="inHand">
        {props.children}
        <canvas ref={shell} />
        <canvas ref={shade} style={{ visibility: 'hidden' }} />
        <canvas ref={prize} style={{ visibility: 'hidden' }} />
        <canvas ref={front} style={{ visibility: 'hidden' }} />
        {(closed || open) && (
          <div className={open ? 'grasp whole' : 'grasp'} onPointerDown={closed ? twistByHand : turnByHand} />
        )}
        {closed && capsuleColor && !locked && (
          <Guide
            key={again ? 'again' : 'twist'}
            view={[390, 390]}
            mark="M203 193Q180 188 157 180M169 172L156 179L165 191"
            move="translate(-10px,-3px)"
            words={again ? 'タップで\nもう一度' : 'ひねるか\nタップ'}
            at={[195, 318]}
            fontSize={Math.min(size.note * fontScale, 18)}
          />
        )}
        {open && mark && (
          <Guide
            key={mark.id}
            view={[390, 390]}
            {...mark}
            fontSize={Math.min(size.note * fontScale, 18)}
            linger={mark.leaving ? 0 : LINGER}
            onGone={() => (guide.current.gone = true)}
          />
        )}
      </div>
      <div className="foot">
        <div className="aside" style={body}>
          {open ? (
            item?.sub && (
              <div style={{ fontSize: size.note * fontScale }}>
                {editable(item.sub, props.onWords)}
              </div>
            )
          ) : making ? (
            <div className="explain" style={{ fontSize: size.machine * fontScale }}>
              {props.lead}
            </div>
          ) : (
            again && <div className="explain">{capsuleNote}</div>
          )}
        </div>
        {props.onPull && (
          <div className={props.onAgain ? 'band' : 'band alone'}>
            {open && (
              <>
                <Pull
                  follow={hand}
                  fontSize={Math.min(size.body * fontScale, 22)}
                  onPull={() => void props.onPull!().catch(fail)}
                >
                  {props.pullWords ?? '下へ引いて、たなへ'}
                </Pull>
                {props.onAgain && (
                  <NextCoin
                    fontSize={Math.min(size.note * fontScale, 20)}
                    onNext={() => void props.onAgain!().catch(fail)}
                    onError={fail}
                  />
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** 次の硬貨。タップか上へはじくと、機械へ戻る。硬貨はまだ入らない */
function NextCoin({
  fontSize,
  onNext,
  onError,
}: {
  fontSize: number
  onNext: () => void
  onError: (error: unknown) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let coin: ReturnType<typeof mount> | undefined
    try {
      coin = mount(canvas.current!, buildCoin(), COIN_VIEW)
      coin.draw()
    } catch (e) {
      onError(e)
    }
    return () => coin?.dispose()
  }, [])
  function grab(e: PointerEvent) {
    if (!e.isPrimary) return
    const { style } = canvas.current!
    let up = 0
    let moved = false
    drag(
      e,
      (dx, dy) => {
        moved ||= Math.hypot(dx, dy) >= TAP
        up = -dy
        style.translate = `0 ${Math.min(0, dy)}px`
      },
      (cancelled) => {
        style.translate = ''
        if (!cancelled && (!moved || up >= FLICK)) onNext()
      },
    )
  }
  return (
    <div className="grasp next" onPointerDown={grab}>
      <i />
      <div>
        <canvas ref={canvas} />
      </div>
      <span style={{ fontSize }}>もう一度</span>
    </div>
  )
}
