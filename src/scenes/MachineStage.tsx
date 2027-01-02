'use dom'

import { useEffect, useRef, useState, type PointerEvent, type Ref } from 'react'
import * as T from 'three'
import { buildCoin, buildMachine, COIN_VIEW, MACHINE_VIEW } from '@/recipe/machine'
import type { Look } from '@/lib'
import { createPile, RADIUS, START, sunk } from '@/recipe/pile'
import type { TiltHandle } from '@/recipe/tilt'
import type { SceneItem } from '@/ui/scene'
import { messages } from '@/ui/messages'
import { color, size, space, stageCss, motion } from '@/ui/theme'
import { Guide } from './Guide'
import ItemStage, { type Origin } from './ItemStage'
import { clamp, drag, ease, mount, useLive, type Common } from './live'
import { Heart, ItemPicture, itemPhoto, Pictures, wishing } from './Picture'

type Props = Common & {
  /** 端末の傾き。中の品の部品が受け取る */
  ref?: Ref<TiltHandle>
  look: Look
  price: number
  lineup: SceneItem[]
  /** 品ぞろえの品の「ほしい」を付ける、外す */
  onWant: (itemId: string, wanted: boolean) => Promise<void>
  coin: 'free' | 'coin' | null
  /** 無料でまわせる、あと回数 */
  freeRolls: number
  phase: 'waiting' | 'checking' | 'unsure' | 'ready'
  /** 返事が届かず、コインを使ったかを確かめている */
  unsure: boolean
  /** 取り出したカプセルから出た品 */
  item: SceneItem | null
  secret?: boolean
  failures: number
  onCoinIn: () => Promise<void>
  onShop: () => Promise<void>
  onTake: () => Promise<void>
  onTwisted: () => Promise<void>
  onAgain: () => Promise<void>
  onShelf: () => Promise<void>
}

const css =
  stageCss +
  `
/* 空いた高さいっぱいに、幅390の絵を置く。左右の余白は画面の外へ出し、広い屋根が切れないように右へ寄せる */
/* いちばん低くても、受け口の高さ（舞台の18%）が44px以上になる */
.play .bay { position:relative; flex:1 0 250px; width:100%; container-type:size; display:flex; align-items:center; justify-content:center }
.play .cabinet { position:relative; width:min(106cqw, 100cqh * 390 / 368); aspect-ratio:390/368; translate:1.5% }
.cabinet .view { position:absolute; inset:0; transform-origin:0 0; transition:transform ${motion.view}ms ease-in-out }
.cabinet .machine { left:-10.77%; width:94.36% }
.cabinet .coin, .cabinet .token, .cabinet .trace { position:absolute; width:24.62%; height:26.09%; top:45.65%; left:70.77% }
.cabinet .token { will-change:transform }
.cabinet button.trace { width:22%; height:23.31%; top:47.04%; left:72.08%; min-width:0; min-height:0; padding:0; border:2px solid ${color.line}; border-radius:50%; display:flex; flex-direction:column; align-items:center; justify-content:center; line-height:1.2 }
.cabinet button.trace span { word-break:keep-all; overflow-wrap:normal }
.cabinet .price { position:absolute; left:84.5%; bottom:56%; translate:-50%; white-space:nowrap; line-height:1.42 }
.cabinet .price div { white-space:nowrap }
.cabinet .handle { left:11%; top:46%; width:34%; height:36%; border-radius:50% }
.cabinet .outlet { left:15%; top:74%; width:39%; height:18% }
.play .status { position:absolute; bottom:0; left:50%; translate:-50%; width:max-content; max-width:calc(100% - ${space.side * 2}px); padding:${space.small}px ${space.medium}px; border-radius:${space.large}px; background:${color.white}; box-shadow:0 2px 12px ${color.shade}; white-space:pre-line }
.play .status button.main { display:block; width:auto; margin:${space.small}px auto 0; padding:0 ${space.large * 2}px }
.play .panel { position:relative; width:calc(100% - ${space.medium * 2}px); padding:${space.small}px 0; margin-top:${space.small}px; border-radius:${space.large}px; background:${color.white} }
.play .odds { display:flex; flex-wrap:wrap; justify-content:center; gap:0 1.4em; width:100%; padding:${space.small}px ${space.medium}px }
.play .prizes { display:flex; width:100%; justify-content:center; flex-wrap:wrap; gap:6px 0; padding:0 ${space.small}px; line-height:1.24; letter-spacing:-.05em }
.play .prizes button { display:flex; flex-direction:column; width:25%; padding:0 2px; color:inherit; font:inherit; letter-spacing:inherit }
.prizes .photo { width:min(74px,100%) }
.play .prizes.wide button { width:33.33% }
.play .gone { opacity:0; visibility:hidden; transition:opacity ${motion.quick}ms, visibility 0s ${motion.quick}ms }
/* 品ぞろえが現れて、視点が引くまでは、覆って触れないようにする。続けて2回タップしても、「ほしい」が付かない */
.play section:not(.gone) .panel::after { content:''; position:absolute; inset:0; animation:cover ${motion.view}ms forwards }
@keyframes cover { to { visibility:hidden } }
`
const circle = 2 * Math.PI
const teeth = 12
/** 機械の絵を幅390に置いたときの位置。コインは手元からのずれ */
const RIM = { x: -134, y: 22 }
const KNOB = { x: 109, y: 235, radius: 51 }
const OUTLET = { x: 161, y: 309, size: 32 }
/** これより指が動かなければ、タップ */
const TAP = 5
/** 有料の硬貨を、1回目のタップから2回目で入れられる間（ミリ秒） */
const CONFIRM = 3000
const toSlot = 'M270 234Q240 258 204 242M218 240L203 241L206 256'
const fromOutlet = 'M290 304Q240 334 188 316M203 311L187 315L193 330'
/** 端末の文字の大きさに合わせる上限。これより大きくすると、機械が縮んで、言葉が重なる */
const LARGEST = 1.4
/** 硬貨を入れた後の、操作する所への寄り方。[倍率、幅390の絵の上で左上がずれる長さ] */
const CLOSE = { handle: [1.15, 32, -30], outlet: [1.1, 39, -29] }
/** しかくより屋根が高い形の寄り方。屋根が舞台の上端と左端に収まるように、浅く寄る */
const CLOSE_TALL: typeof CLOSE = { handle: [1.08, 39, -7], outlet: [1.05, 47, -7] }

/** 窓の中のカプセルを、山のいまの位置へ動かす。回った分は、動いた長さから決める */
function pour(groups: T.Group[], { balls }: ReturnType<typeof createPile>) {
  const axis = new T.Vector3()
  balls.forEach((ball, i) => {
    const group = groups[i]
    const { home, turn } = group.userData
    const { position, quaternion } = group
    const x = home.x + ball.x - START[i].x
    const z = home.z + ball.z - START[i].z
    axis.set(z - position.z, 0, position.x - x)
    const length = axis.length()
    if (length > 0) quaternion.premultiply(turn.setFromAxisAngle(axis.divideScalar(length), length / RADIUS))
    position.set(x, home.y + ball.y - START[i].y, z)
    group.visible = !sunk(ball)
    group.updateMatrixWorld()
    // 空の光も、動いた先でさえぎる物を調べる
    const surface = (group.children[0] as T.Mesh).material as T.ShaderMaterial
    surface.uniforms.rest.value.copy(group.matrixWorld)
  })
}

/** 残りの分だけ、取っ手の周りを右へ回る矢印 */
function toTurn(left: number) {
  const at = (degree: number, radius = KNOB.radius) => {
    const a = (degree * Math.PI) / 180
    return `${(KNOB.x + radius * Math.cos(a)).toFixed(1)} ${(KNOB.y + radius * Math.sin(a)).toFixed(1)}`
  }
  const end = 165 + 290 * left
  const { radius } = KNOB
  return `M${at(165)}A${radius} ${radius} 0 ${left > 0.62 ? 1 : 0} 1 ${at(end)}M${at(end - 16, radius + 11)}L${at(end)}L${at(end - 19, radius - 10)}`
}

function Odds({
  lineup,
  scale,
  onPick,
}: {
  lineup: SceneItem[]
  scale: number
  onPick: (item: SceneItem, place: HTMLElement) => void
}) {
  const regular = lineup.filter((x) => !x.silhouette)
  const secrets = lineup.filter((x) => x.silhouette)
  return (
    <>
      <div className="odds" style={{ fontSize: size.odds * scale }}>
        <span>
          定番{regular.length}種　各 {regular[0].sub}
        </span>
        {secrets.length > 0 && (
          <span>
            シークレット{secrets.length > 1 ? `${secrets.length}種　各` : '　'}
            {secrets[0].sub}
          </span>
        )}
      </div>
      <div className={'prizes' + (scale > 1.1 ? ' wide' : '')} style={{ fontSize: size.note * scale }}>
        {lineup.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={`${item.label}、ほしい ${item.sub}`}
            aria-pressed={item.wanted}
            onClick={(e) => onPick(item, e.currentTarget)}
          >
            <ItemPicture item={item}>
              <Heart on={!!item.wanted} />
            </ItemPicture>
            {item.label}
          </button>
        ))}
      </div>
    </>
  )
}

export default function MachineStage(props: Props) {
  const { look, coin, lineup, phase, reduceMotion } = props
  const fontScale = Math.min(props.fontScale, LARGEST)
  const { stop, animate, wait, feel, play, fail, touched } = useLive(props)
  const canvas = useRef<HTMLCanvasElement>(null)
  const token = useRef<HTMLCanvasElement>(null)
  const money = useRef<ReturnType<typeof mount> | null>(null)
  const machine = useRef<ReturnType<typeof mount> | null>(null)
  const angle = useRef(0)
  const asked = useRef(false)
  const [pile] = useState(createPile)
  /** 山を動かしている間の、次の描画の予約。rolling は受け口の玉が動いている間 */
  const tumbling = useRef(0)
  const rolling = useRef(false)
  const knocked = useRef(0)
  /** 品の絵まで、全部見える */
  const [loaded, setLoaded] = useState(false)
  const [drawn, setDrawn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  /** コインが機械の中にある。settled は、中に落ちて止まった後 */
  const [inside, setInside] = useState(phase !== 'waiting')
  const [settled, setSettled] = useState(inside)
  /** 越えた段の数 */
  const [passed, setPassed] = useState(0)
  const [dropped, setDropped] = useState(false)
  const [origin, setOrigin] = useState<Origin | null>(null)
  /** 有料の硬貨を1回タップして、2回目を待っている */
  const [armed, setArmed] = useState(false)
  const turnable = settled && phase === 'ready' && !dropped
  const idle = loaded && !busy && !dragging
  const retry = settled && phase === 'unsure'
  const sample = lineup[0]

  useEffect(() => {
    let active = true
    async function setup() {
      const model = buildMachine(look, sample.recipe, true)
      // 動く玉は、撮影台で影を焼き込む前に隠す。影は主照明が描く
      const { ball, pile: capsules } = model.live
      for (const group of [...ball, ...capsules]) group.visible = false
      machine.current = mount(canvas.current!, model, MACHINE_VIEW)
      for (const group of capsules) {
        group.visible = true
        group.userData.start = group.quaternion.clone()
        group.userData.turn = new T.Quaternion()
      }
      pile.reset()
      machine.current.draw()
      money.current = mount(token.current!, buildCoin(), COIN_VIEW)
      money.current.draw()
      setDrawn(true)
      await Promise.all(lineup.map(itemPhoto))
      if (active) setLoaded(true)
    }
    void setup().catch((e) => {
      if (active) fail(e)
    })
    return () => {
      active = false
      still()
      machine.current?.dispose()
      money.current?.dispose()
    }
  }, [look.color, look.capsuleColor, look.shape, sample.id])

  function still() {
    cancelAnimationFrame(tumbling.current)
    tumbling.current = 0
  }
  /** 山が落ち着くまで動かして描く。止まったら、きれいな1枚を描いて終わる */
  function tumble() {
    if (tumbling.current) return
    let last = performance.now()
    const tick = (now: number) => {
      try {
        const { moving, hit } = pile.advance(Math.max(0, now - last) / 1000)
        last = now
        const body = machine.current!
        pour(body.model.live.pile, pile)
        // 強い当たりだけを、間をあけて鳴らす
        if (hit > 130 && now - knocked.current > motion.knock) {
          knocked.current = now
          play('bounce', 0, { speed: 1.7, level: 0.35 })
          feel('soft', null)
        }
        tumbling.current = moving ? requestAnimationFrame(tick) : 0
        if (moving) body.draw(true)
        else if (!rolling.current) body.draw()
      } catch (error) {
        fail(error)
      }
    }
    tumbling.current = requestAnimationFrame(tick)
  }

  /** depth は投入口に向いて縦になる度合い、sunk は沈んだ度合い */
  function place(x: number, y: number, depth: number, sunk = 0) {
    money.current!.turn(COIN_VIEW.yaw - 70 * depth, COIN_VIEW.pitch * (1 - depth))
    money.current!.draw(depth > 0)
    token.current!.style.transform =
      `translate(${(x / 96) * 100}%,${(y / 96) * 100}%) scale(${1 - 0.42 * depth})` +
      ` translateX(${-3 * sunk}%) scaleX(${1 - 0.8 * sunk})`
  }
  const tilt = (x: number) => 0.55 * clamp(x / RIM.x)
  /** コインを手元へ戻す */
  function goBack(x: number, y: number, depth: number, from?: number) {
    setBusy(true)
    animate(
      motion.appear,
      (t) => place(x * (1 - ease(t)), y * (1 - ease(t)), depth * (1 - ease(t))),
      () => setBusy(false),
      from,
    )
  }
  function insert(x = 0, y = 0, depth = 0) {
    setArmed(false)
    setBusy(true)
    const byHand = x !== 0
    animate(
      byHand ? motion.quick : motion.carry,
      (t) => {
        const p = ease(t)
        const arc = byHand ? 0 : 9 * Math.sin(t * Math.PI)
        place(x + (RIM.x - x) * p, y + (RIM.y - y) * p - arc, depth + (1 - depth) * p)
      },
      (rim) => {
        feel('soft', 'rim')
        wait(
          motion.rim,
          (sink) => {
            feel('thud', 'coin')
            void props.onCoinIn().catch(fail)
            animate(
              motion.sink,
              (t) => place(RIM.x, RIM.y, 1, t * t),
              (end) => {
                setInside(true)
                setBusy(false)
                wait(motion.settle, () => setSettled(true), end)
              },
              sink,
            )
          },
          rim,
        )
      },
    )
  }
  /** 手本：投入口の近くまで行って、手元へ戻る */
  function demonstrate() {
    animate(motion.nudge, (t) => {
      const p = t < 1 ? 0.75 * Math.sin(Math.PI * t) : 0
      place(RIM.x * p, RIM.y * p, tilt(RIM.x * p))
    })
  }
  function tapCoin() {
    if (coin === 'free' || armed) return insert()
    setArmed(true)
    demonstrate()
  }
  function grab(e: PointerEvent) {
    if (!idle || !e.isPrimary) return
    // 手本の途中なら、やめて手元から始める
    stop()
    place(0, 0, 0)
    setDragging(true)
    feel('soft')
    const scale = 390 / e.currentTarget.parentElement!.getBoundingClientRect().width
    let x = 0,
      y = 0,
      depth = 0,
      near = false,
      moved = false
    drag(
      e,
      (dx, dy) => {
        if (!moved && Math.hypot(dx, dy) < TAP) return
        moved = true
        setArmed(false)
        x = dx * scale
        y = dy * scale
        // 近づくほど投入口に吸い寄せ、縁で止める
        const far = Math.hypot(x - RIM.x, y - RIM.y)
        const pull = 1 - ease(clamp((far - 18) / 52))
        if (near !== far < (near ? 60 : 46)) {
          near = !near
          if (near) feel('soft')
        }
        x += (RIM.x - x) * pull
        y += (RIM.y - y) * pull
        depth = Math.max(tilt(x), pull)
        place(x, y, depth)
      },
      (cancelled) => {
        setDragging(false)
        if (!moved) {
          if (!cancelled) tapCoin()
        } else if (near && !cancelled) insert(x, y, depth)
        else goBack(x, y, depth)
      },
    )
  }
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), CONFIRM)
    return () => clearTimeout(timer)
  }, [armed])

  useEffect(() => {
    if (phase !== 'waiting') {
      asked.current = true
      // 読み込み直した画面は waiting で組み立ち、いまの phase は後から届く。ここで入れていないコインは、入って止まった姿にする
      if (!busy && !inside) {
        setInside(true)
        setSettled(true)
      }
      return
    }
    if (!asked.current) return
    asked.current = false
    stop()
    setInside(false)
    setSettled(false)
    if (!origin) {
      // 使われなかったコインが、投入口から戻ってくる
      feel('soft', 'rim')
      goBack(RIM.x, RIM.y, 1)
      return
    }
    // もう一度まわす。機械と品ぞろえの絵はそのまま使う
    setOrigin(null)
    setDropped(false)
    setPassed(0)
    angle.current = 0
    still()
    pile.reset()
    const { live } = machine.current!.model
    live.ball[0].visible = false
    // はじめの向きのまま、はじめの場所へ戻す。動いた長さで回らないように、先に場所を戻しておく
    for (const { position, quaternion, userData } of live.pile) {
      position.copy(userData.home)
      quaternion.copy(userData.start)
    }
    pour(live.pile, pile)
    live.handle[0].rotation.z = 0
    machine.current!.draw()
    place(0, 0, 0)
  }, [phase])

  useEffect(() => {
    if (!settled || dropped) return
    if (phase === 'ready') {
      // 掛け金が外れて、取っ手が動くようになる
      feel('tick', 'set')
      const handle = machine.current!.model.live.handle[0]
      animate(motion.appear, (t) => {
        handle.rotation.z = -0.07 * Math.sin(circle * t) * (1 - t)
        machine.current!.draw(t < 1)
      })
    }
    if (phase === 'checking') {
      let times = 0
      const timer = setInterval(() => {
        play('bounce', 0, { speed: 1.7 })
        play('bounce', 130, { speed: 1.9, level: 0.6 })
        if (++times === 4) clearInterval(timer)
      }, 900)
      return () => clearInterval(timer)
    }
  }, [settled, phase])

  /** 段の手前で重く、越えると次の谷へ。最後の段は、いちばん重い */
  function turn(units: number) {
    const before = Math.floor(angle.current)
    const now = Math.floor(units)
    if (now > before && now < teeth) {
      play('tick', 0, { speed: 1 + 0.02 * now })
      feel('tick', null)
    }
    if (now === teeth - 1 && units - now > 0.3 && angle.current - now <= 0.3) play('strain')
    if (units > angle.current) {
      // 動きを減らす設定では、タップで回すと1回で全部の段が進むので、1段分だけ軽く揺する
      const moving = reduceMotion
        ? pile.stir(Math.min(1, units - angle.current), 0.3)
        : pile.stir(units - angle.current)
      if (moving) tumble()
    }
    angle.current = units
    const lag = (1 - Math.cos(units * circle)) * (now === teeth - 1 ? 0.15 : 0.1)
    machine.current!.model.live.handle[0].rotation.z = (-(units - lag) * circle) / teeth
    machine.current!.draw(!!tumbling.current || units % 1 > 0 || units === teeth)
  }
  function crankByHand(e: PointerEvent) {
    if (!e.isPrimary || !idle || !turnable) return
    stop()
    setDragging(true)
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2,
      y = e.clientY - rect.top - rect.height / 2
    let last: number | undefined = Math.hypot(x, y) > 10 ? Math.atan2(y, x) : undefined
    let moved = false
    drag(
      e,
      (dx, dy) => {
        if (!moved && Math.hypot(dx, dy) < TAP) return
        moved = true
        if (angle.current === teeth) return
        if (Math.hypot(x + dx, y + dy) < 10) {
          last = undefined
          return
        }
        const next = Math.atan2(y + dy, x + dx)
        if (last !== undefined) {
          const delta = Math.atan2(Math.sin(next - last), Math.cos(next - last))
          if (delta > 0 && delta < Math.PI * 0.75) {
            // 最後の段は、指を倍ほど動かさないと進まない
            const step = ((delta / circle) * teeth) / (angle.current >= teeth - 1 ? 1.8 : 1)
            turn(Math.min(teeth, angle.current + step))
            if (angle.current === teeth) drop()
          }
        }
        last = next
      },
      (cancelled) => {
        setDragging(false)
        if (!moved) {
          if (!cancelled) crank()
          return
        }
        const from = angle.current
        if (from === teeth) return
        // 越えられなかった段の分は、手前の段へ戻る
        const notch = Math.floor(from)
        setPassed(notch)
        if (from > notch)
          animate(
            motion.notch,
            (t) => turn(t < 1 ? from + (notch - from) * ease(t) : notch),
            () => feel('soft'),
          )
      },
    )
  }
  function crank() {
    setBusy(true)
    const start = angle.current
    const light = (motion.turn * (teeth - 1 - start)) / (teeth - 1)
    const all = light + motion.heavy
    animate(
      all,
      (t) => {
        const heavy = (t * all - light) / motion.heavy
        turn(t === 1 ? teeth : heavy < 0 ? start + ((teeth - 1 - start) * t * all) / light : teeth - 1 + heavy ** 2.2)
      },
      () => drop(),
    )
  }

  function drop() {
    setBusy(true)
    setPassed(teeth)
    feel('thud', 'last')
    // 山の1個が床の下へ抜けて、その音が中を転がる
    rolling.current = true
    pile.drop()
    tumble()
    // 見えない所を転がる。中の2つの当たりで、機械もわずかに揺れる
    play('inside', 60)
    for (const at of [210, 390]) feel('soft', null, at)
    if (!reduceMotion) {
      canvas.current!.animate(
        [
          { transform: 'none', offset: 0 },
          { transform: 'none', offset: 0.44 },
          { transform: 'translate(-1.5px,1px)', offset: 0.5 },
          { transform: 'none', offset: 0.6 },
          { transform: 'none', offset: 0.83 },
          { transform: 'translate(1.5px,1px)', offset: 0.89 },
          { transform: 'none', offset: 1 },
        ],
        motion.inside,
      )
      const land = motion.inside + motion.fall
      feel('thud', 'thud', land)
      play('roll', land + 20)
      feel('soft', 'bounce', land + motion.bounce)
      play('bounce', land + motion.bounce + motion.hop, { speed: 0.92, level: 0.55 })
    } else feel('thud', 'thud', motion.inside + motion.quick)
    const body = machine.current!
    const [ball] = body.model.live.ball
    const { home } = ball.userData
    /** はねている高さ。at は、はね始めてからの割合 */
    const hop = (at: number, height: number) => 4 * height * at * (1 - at)
    wait(motion.inside, (start) => {
      ball.visible = true
      animate(
        motion.drop,
        (t) => {
          const at = t * motion.drop - motion.fall
          const fall = clamp(at / motion.fall + 1)
          const left = (1 - clamp(at / (motion.drop - motion.fall))) ** 2
          const second = at - motion.bounce
          const height =
            at < 0
              ? 7 * (1 - fall ** 2)
              : second < 0
                ? hop(at / motion.bounce, 4)
                : hop(clamp(second / motion.hop), 1.4)
          ball.position.set(home.x - 24 * left, home.y + height, home.z - 18 * (1 - fall))
          ball.rotation.z = 3.2 * left
          body.draw(t < 1)
        },
        () => {
          rolling.current = false
          setBusy(false)
          setDropped(true)
        },
        start,
      )
    })
  }

  /** 受け口の玉が、そのまま手元へ来る */
  function take() {
    if (!dropped || origin) return
    const rect = canvas.current!.parentElement!.getBoundingClientRect()
    const scale = rect.width / 390
    feel('soft')
    setOrigin({ x: rect.left + OUTLET.x * scale, y: rect.top + OUTLET.y * scale, size: OUTLET.size * scale })
    // 機械は隠れるので、山が動いていても描くのをやめ、手元へ来る動きを止めない
    still()
    machine.current!.model.live.ball[0].visible = false
    machine.current!.draw(true)
    void props.onTake().catch(fail)
  }
  const holding = !!coin && !inside
  const left = 1 - passed / teeth
  const status = !loaded
    ? '品ぞろえを確認中…'
    : retry
      ? messages.unexpected
      : phase === 'checking' && (settled || props.unsure)
        ? props.unsure
          ? '入ったか確かめています'
          : '確認中…'
        : null
  const guide = dropped
    ? { mark: fromOutlet, move: 'translate(-9px,-3px)', words: 'タップで\n取り出す', at: [80, 276] as const }
    : turnable
      ? {
          mark: toTurn(left),
          move: 'rotate(9deg)',
          origin: [KNOB.x, KNOB.y] as const,
          words: 'ぐるっとまわす',
          at: [KNOB.x, 290] as const,
        }
      : holding
        ? { mark: toSlot, move: 'translate(-9px,-3px)', words: 'つまんで\n投入口へ', at: [324, 274] as const }
        : null
  // 指で触れている間と、動きを減らす設定では、視点を動かさない
  const [zoom, moveX, moveY] =
    reduceMotion || !inside ? [1, 0, 0] : (look.shape === 'box' ? CLOSE : CLOSE_TALL)[dropped && !dragging ? 'outlet' : 'handle']
  return (
    <div className="play stage column" style={{ height: props.height }} {...touched}>
      <style>{css}</style>
      <section className={origin ? 'scroll gone' : 'scroll'}>
        <div className="bay">
          <div className="cabinet">
            <div className="view" style={{ transform: `translate(${moveX / 3.9}%,${moveY / 3.68}%) scale(${zoom})` }}>
              <canvas ref={canvas} className="machine" />
              {idle && !origin && guide && (
                <Guide
                  key={guide.words}
                  view={[390, 368]}
                  mark={guide.mark}
                  move={guide.move}
                  origin={guide.origin && [...guide.origin]}
                  words={guide.words}
                  at={[...guide.at]}
                  fontSize={size.note * fontScale}
                />
              )}
              {!coin && !inside && (
                <button
                  type="button"
                  className="trace"
                  style={{ fontSize: Math.min(size.note * fontScale, 15) }}
                  disabled={!loaded}
                  onClick={() => void props.onShop().catch(fail)}
                >
                  <span aria-hidden="true">＋</span>
                  <span>
                    コインを
                    <wbr />
                    買う
                  </span>
                </button>
              )}
              <canvas
                ref={token}
                className="token"
                style={{ visibility: holding ? 'visible' : 'hidden', opacity: loaded ? 1 : 0.35 }}
              />
              {holding && loaded && !busy && <div className="grasp coin" onPointerDown={grab} />}
              {!inside && loaded && !busy && !dragging && (
                <div className="price" style={{ fontSize: size.odds * fontScale }}>
                  {coin === 'free' ? (
                    <>
                      <i className="dot" />
                      無料 ×{props.freeRolls}
                    </>
                  ) : (
                    <>
                      <div>{armed ? 'もう一度タップ' : 'あした無料'}</div>
                      1枚 {props.price}円
                    </>
                  )}
                </div>
              )}
              {turnable && <div className="grasp handle" onPointerDown={crankByHand} />}
              {dropped && (
                <div
                  className="grasp outlet"
                  onPointerDown={(e) => e.isPrimary && drag(e, () => {}, (cancelled) => cancelled || take())}
                />
              )}
            </div>
          </div>
          {status && (
            <div className="status" role="status" style={{ fontSize: size.note * fontScale }}>
              {status}
              {retry && (
                <button
                  type="button"
                  className="main"
                  style={{ fontSize: size.body * fontScale }}
                  onClick={() => void props.onCoinIn().catch(fail)}
                >
                  確かめる
                </button>
              )}
            </div>
          )}
        </div>
        <div className="panel">
          <Pictures drawing={props.drawing} onError={props.onError}>
            <Odds
              lineup={lineup}
              scale={fontScale}
              onPick={(item, place) => {
                wishing(!item.wanted, place, feel, reduceMotion)
                void props.onWant(item.id, !item.wanted).catch(fail)
              }}
            />
          </Pictures>
        </div>
      </section>
      {drawn && (
        <ItemStage
          fontScale={props.fontScale}
          reduceMotion={reduceMotion}
          drawing={props.drawing}
          height={props.height}
          onError={props.onError}
          onHaptic={props.onHaptic}
          capsuleColor={look.capsuleColor}
          making={false}
          item={props.item}
          secret={props.secret}
          failures={props.failures}
          origin={origin}
          onTwisted={props.onTwisted}
          onAgain={props.onAgain}
          onPull={props.onShelf}
        />
      )}
    </div>
  )
}
