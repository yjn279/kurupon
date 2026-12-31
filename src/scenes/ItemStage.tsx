'use dom'

import { useDOMImperativeHandle } from 'expo/dom'
import { useEffect, useRef, useState, type PointerEvent, type ReactNode, type Ref } from 'react'
import { buildCapsule, CAPSULE_VIEW, marker } from '@/recipe/machine'
import { buildToy, CURVES, type Toy } from '@/recipe/model'
import { LEAN, TOY_VIEW } from '@/recipe/studio'
import { LEVEL, leanOf, type TiltHandle } from '@/recipe/tilt'
import { capsuleNote } from '@/ui/messages'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space, stageCss } from '@/ui/theme'
import { clamp, drag, ease, mount, split, useLive, type Common } from './live'

/** 受け口の玉の中心と直径。画面の左上からの長さ */
export type Origin = { x: number; y: number; size: number }

type Props = Common & {
  /** 端末の傾きを受け取る。品を手に取る画面は、この部品が1つだけ持つ */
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
  onAgain?: () => Promise<void>
  onShelf?: () => Promise<void>
}
/** 傾きが止まってから、きれいな1枚を描くまでの時間（ミリ秒） */
const REST = 250
/** 指1px で回す角度と、勢いが止まったとみなす速さ（度、ミリ秒あたりの度） */
const TURN = 0.72
const SLOW = 0.02

const css =
  stageCss +
  `
/* 品は、枠の外の名前やボタンの所まで動いても切れない。全部が入りきらない大きな文字のときだけ、画面ごと送る */
.play.held { position:relative; display:grid; grid-template:1fr minmax(220px, min(100vw, 440px)) auto / 100%; justify-items:center; overflow:hidden auto }
.play.hand { position:absolute; inset:0 }
.held .foot { position:relative; background:none }
.play .question { max-width:480px; display:flex; flex-direction:column; justify-content:center; min-height:2.6em; padding:${space.small}px ${space.side}px; font-weight:850; line-height:1.3 }
.question > span { animation:appear ${motion.appear}ms }
.play .rare { display:block; color:${color.press}; margin-bottom:${space.small}px; font-size:.55em }
.play .inHand { height:100%; aspect-ratio:1; position:relative }
.inHand canvas { will-change:transform }
.inHand .grasp { inset:7%; border-radius:50% }
.play .aside { display:flex; flex-direction:column; align-items:center; justify-content:flex-end; min-height:${size.button + space.large}px; padding:0 ${space.side}px }
.play .choices { display:flex; flex-wrap:wrap; justify-content:center; gap:0 ${space.small}px }
.play .choices button { font-size:inherit }
.play .explain { padding-bottom:${space.large}px; word-break:keep-all; overflow-wrap:anywhere }
.play .explain:not(.quiet) { animation:appear ${motion.appear}ms }
.hand .question > span, .hand .explain:not(.quiet) { animation-delay:${motion.quick}ms; animation-fill-mode:backwards }
.play .quiet { visibility:hidden }
`

export default function ItemStage(props: Props) {
  const { item, capsuleColor, reduceMotion, fontScale, secret, making, origin, failures = 0 } = props
  const { stop, animate, wait, feel, play, fail, touched } = useLive(props)
  const latest = useRef(props)
  latest.current = props
  const shell = useRef<HTMLCanvasElement>(null)
  const shade = useRef<HTMLCanvasElement>(null)
  const prize = useRef<HTMLCanvasElement>(null)
  /** カプセルの手前の側。開くまで、品はこの後ろに隠れる */
  const front = useRef<HTMLCanvasElement>(null)
  const capsule = useRef<ReturnType<typeof mount> | null>(null)
  const toy = useRef<ReturnType<typeof mount<Toy>> | null>(null)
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
  /** 仕掛けごとの、動き終わった後の値（開いた、入れ替わったは 1）と、次に動かす番 */
  const acting = useRef({ settled: [0, 0], next: 0 })
  /** 仕掛けごとの、傾きを除いた今の値 */
  const values = useRef([0, 0])
  /** 傾きで、品の向きに足す角度と、揺れる部分の値 */
  const lean = useRef(leanOf(LEVEL))
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** 回しているのは、指か、離した後の勢いとボタンか */
  const turning = useRef<'hand' | 'coast' | null>(null)
  const locked = busy || !loaded || dragging
  const closed = scene === 'closed'
  const open = scene === 'open'

  useDOMImperativeHandle<TiltHandle>(props.ref ?? null, () => ({ tilt: (x: number, y: number) => tilt(x, y) }), [])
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
  /** 仕掛けを value の姿にする。揺れる仕掛けは、傾きの分だけ、描く範囲を超えずにずれる */
  function put(i: number, value: number) {
    values.current[i] = value
    const sway = latest.current.item!.recipe.acts![i].do === 'swing' ? lean.current.sway : 0
    toy.current!.model.move(i, sway ? Math.max(-0.4, Math.min(1, value + sway)) : value)
  }
  /** 端末の傾きが変わった */
  function tilt(x: number, y: number) {
    lean.current = leanOf({ x, y })
    if (!toy.current) return
    toy.current.turn(...facing())
    latest.current.item?.recipe.acts?.forEach((_, i) => put(i, values.current[i]))
    toy.current.draw(true)
    // 傾きが止まったら、きれいな1枚にする。指で回している間は描かない
    clearTimeout(resting.current)
    resting.current = setTimeout(() => {
      if (turning.current !== 'hand') toy.current?.draw()
    }, REST)
  }
  /** 品を、見せる前に組み立てて描いておく */
  function set(item: SceneItem) {
    direction.current = { yaw: item.recipe.yaw ?? TOY_VIEW.yaw, pitch: item.recipe.pitch ?? TOY_VIEW.pitch }
    values.current = [0, 0]
    pressed.current = { depth: 0, held: false }
    acting.current = { settled: [0, 0], next: 0 }
    turning.current = null
    const place = (canvas: HTMLCanvasElement, silhouette: boolean) => {
      const model = buildToy(item.recipe, { silhouette })
      const placed = mount(canvas, model, TOY_VIEW, model)
      placed.turn(...facing())
      placed.draw()
      return placed
    }
    toy.current = place(prize.current!, item.silhouette)
    if (!latest.current.secret || !capsuleColor) return
    place(shade.current!, true).dispose()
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
      toy.current?.dispose()
      toy.current = null
      setScene('hush')
    }
  }, [item?.id, capsuleColor])

  useEffect(() => {
    if (item || !toy.current || !capsule.current) return
    // 次のカプセルのために、閉じた姿へ戻す
    stop()
    toy.current.dispose()
    toy.current = null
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

  function twistByHand(e: PointerEvent) {
    if (locked || !e.isPrimary) return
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
    const finish = () => {
      done = true
      setDragging(false)
      commit()
    }
    drag(
      e,
      (dx, dy) => {
        if (done) return
        const t = clamp((way * (dx + 0.22 * dy)) / (0.25 * rect.width))
        pose(t)
        // そろったら、指を離すのを待たない
        if (t === 1) finish()
      },
      (cancel) => {
        if (done) return
        const start = twisted.current
        if (!cancel && start >= 0.82) {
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
  function look() {
    turning.current = 'coast'
    act(0)
    let last = 0
    animate(motion.look, (t) => {
      const now = 45 * ease(t)
      rotate(now - last, 0, t === 1)
      last = now
    })
  }
  /** 反応の途中の姿。0.5 でいちばん大きく動き、0 と 1 で元に戻る。squash は着地でつぶれた割合 */
  function act(progress: number, squash = 0, still = progress === 1) {
    const { model, draw } = toy.current!
    model.react(progress)
    settle()
    model.object.scale.set(1 + 0.5 * squash, 1 - squash, 1 + 0.5 * squash)
    draw(!still || turning.current === 'hand')
  }
  /** 仕掛けを、動き終わった姿にそろえる */
  function settle() {
    item!.recipe.acts?.forEach((_, i) => put(i, acting.current.settled[i]))
  }
  /** 仕掛けを、触るたびに順に1つ動かす */
  function work() {
    const acts = item!.recipe.acts!
    const i = acting.current.next++ % acts.length
    const kind = acts[i].do
    // 前の動きが途中なら、終わらせてから始める
    stop()
    settle()
    const from = acting.current.settled[i]
    if (kind === 'open' || kind === 'swap') acting.current.settled[i] = 1 - from
    feel(kind === 'swap' || kind === 'light' ? 'pop' : 'soft')
    const duration = kind === 'spin' ? motion.turn : motion.touch
    const show = (value: number, moving: boolean) => {
      put(i, value)
      toy.current!.draw(moving || turning.current === 'hand')
    }
    // 光は、動きを減らす設定でも、光った姿を見せてから消す
    if (reduceMotion && kind === 'light') {
      show(1, true)
      wait(duration, () => show(0, false))
      return
    }
    // 開いた物と替わった物は、もう一度触ると休みへ戻る
    animate(duration, (t) => show(from ? 1 - CURVES[kind](t) : CURVES[kind](t), t < 1))
  }
  function react() {
    const { touch, acts } = item!.recipe
    if (acts) {
      work()
      return
    }
    if (touch === 'press') {
      push()
      release()
      return
    }
    feel(touch === 'flash' ? 'pop' : 'soft')
    if (reduceMotion && touch !== 'flash') return
    let swings = 0
    animate(
      motion.touch,
      (t) => {
        act(reduceMotion ? 0.5 : t)
        // 揺れて足元に戻るたびに、床が鳴る
        const passed = Math.floor(3.5 * t + 0.5)
        if (touch === 'rock' && passed > swings && t < 1) feel('soft')
        swings = passed
      },
      (end) => {
        if (reduceMotion) wait(motion.touch, () => act(1), end)
        if (touch !== 'hop') return
        feel('pop', 'bounce')
        animate(motion.land, (t) => act(1, 0.09 * Math.sin(Math.PI * t ** 0.6), t === 1), undefined, end)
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
    act(Math.asin(depth) / Math.PI, 0, depth === 0)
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
    const button = item!.recipe.touch === 'press'
    if (button) push()
    let x = 0,
      y = 0,
      vx = 0,
      vy = 0,
      at = performance.now(),
      moved = false
    drag(
      e,
      (dx, dy) => {
        if (!moved && Math.hypot(dx, dy) < 5) return
        // なぞり始めたら、押すのをやめて回す
        if (!moved && button) {
          pressed.current.held = false
          rise()
        }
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
        // 持ったまま、別の指で「もう一度まわす」を押した
        if (!toy.current) return
        if (!moved) {
          if (button) release()
          else if (!cancel) react()
          return
        }
        const speed = Math.hypot(vx, vy)
        const time = motion.coast * Math.log(speed / SLOW)
        turning.current = null
        if (reduceMotion || cancel || performance.now() - at > 80 || !(time > 0)) {
          toy.current!.draw()
          return
        }
        // 離したときの速さから始め、だんだん遅くする。強くはじくほど、長く回る
        turning.current = 'coast'
        act(0)
        let last = 0
        animate(time, (t) => {
          const now = motion.coast * (1 - Math.exp((-t * time) / motion.coast))
          rotate(vx * (now - last), vy * (now - last), t === 1)
          last = now
        })
      },
    )
  }

  const body = { fontSize: size.body * fontScale }
  const away = origin === null
  const heading = away ? '' : open ? item?.label : scene === 'shade' ? '？？？' : capsuleColor ? 'なにが出る？' : ''
  // 一度ひねったカプセルが閉じたままなら、開ける通信に失敗している
  const again = closed && failures > 0 && twisted.current === 1
  return (
    <div
      className={origin === undefined ? 'play held' : 'play held hand'}
      style={{ height: props.height, visibility: away ? 'hidden' : undefined }}
      {...touched}
    >
      <style>{css}</style>
      <div
        className="question"
        role="heading"
        aria-level={2}
        aria-live="polite"
        style={{ fontSize: `min(${size.reveal * fontScale}px, 12vw)` }}
      >
        {making && !open ? (
          props.title
        ) : (
          <span key={heading}>
            {open && secret && <span className="rare">シークレット</span>}
            {heading}
          </span>
        )}
      </div>
      <div className="inHand" aria-hidden="true">
        {props.children}
        <canvas ref={shell} />
        <canvas ref={shade} style={{ visibility: 'hidden' }} />
        <canvas ref={prize} style={{ visibility: 'hidden' }} />
        <canvas ref={front} style={{ visibility: 'hidden' }} />
        {closed && capsuleColor && !locked && !again && (
          <svg
            viewBox="0 0 390 390"
            fill="none"
            stroke={marker(capsuleColor)}
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M203 193Q180 188 157 180M169 172L156 179L165 191" />
          </svg>
        )}
        {(closed || open) && <div className="grasp" onPointerDown={closed ? twistByHand : turnByHand} />}
      </div>
      <div className="foot">
        <div className="aside" style={body}>
          {open ? (
            <>
              {item?.sub && <div style={{ fontSize: size.note * fontScale }}>{item.sub}</div>}
              <div className="choices">
                <button disabled={locked} onClick={look}>
                  回して見る
                </button>
                <button disabled={locked} onClick={react}>
                  さわる
                </button>
                {props.onShelf && <button onClick={() => void props.onShelf!().catch(fail)}>たなへ</button>}
              </div>
            </>
          ) : making ? (
            <div className="explain" style={{ fontSize: size.machine * fontScale }}>
              {props.lead}
            </div>
          ) : (
            capsuleColor && (
              <div className={closed && !away ? 'explain' : 'explain quiet'}>
                {again ? capsuleNote : '上をひねって、三角をそろえる'}
              </div>
            )
          )}
        </div>
        {open
          ? props.onAgain && (
              <button className="main" style={body} onClick={() => void props.onAgain!().catch(fail)}>
                もう一度まわす
              </button>
            )
          : capsuleColor && (
              <button
                className={closed ? 'main' : 'main quiet'}
                style={body}
                disabled={locked}
                onClick={() => commit()}
              >
                {again ? 'もう一度あける' : 'ひねってあける'}
              </button>
            )}
      </div>
    </div>
  )
}
