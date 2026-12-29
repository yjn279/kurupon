'use dom'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { buildCoin, buildMachine, COIN_VIEW, MACHINE_VIEW } from '@/recipe/machine'
import { toyPhoto } from '@/recipe/photos'
import type { SceneItem } from '@/ui/scene'
import { color, size, space, stageCss, motion } from '@/ui/theme'
import { clamp, drag, ease, mount, useLive, type Common } from './live'

type Props = Common & {
  color: string
  price: number
  lineup: SceneItem[]
  coin: 'free' | 'coin' | null
  phase: 'waiting' | 'checking' | 'ready'
  onCoinIn: () => Promise<void>
  onDropped: () => Promise<void>
  onTake: () => Promise<void>
  onShop: () => Promise<void>
}

const css =
  stageCss +
  `
.play .cabinet { position:relative; width:100%; aspect-ratio:390/368; max-width:390px; overflow:hidden }
.cabinet .machine { left:-10.77%; width:94.36% }
.cabinet .coin { pointer-events:auto; width:24.62%; height:26.09%; top:45.65%; left:70.77%; will-change:transform }
.cabinet .hint { position:absolute; width:31%; right:1.4%; top:72%; font-size:${size.note}px; color:${color.quiet}; line-height:1.42 }
.cabinet .price { top:auto; bottom:56%; color:${color.ink}; font-size:${size.note + 1}px }
.cabinet .handle { left:11%; top:46%; width:34%; height:36%; border-radius:50% }
.cabinet .outlet { left:15%; top:74%; width:39%; height:18% }
.cabinet .hint.next { top:49%; color:${color.ink}; width:27% }
.play .odds { display:flex; flex-wrap:wrap; justify-content:center; gap:0 1.4em; width:100%; border-top:1px solid ${color.line}; padding:${space.medium}px ${space.medium}px ${space.small}px; font-size:14px }
.play .prizes { display:flex; width:100%; justify-content:center; flex-wrap:wrap; gap:6px 0; padding:0 ${space.medium}px; font-size:${size.note}px; line-height:1.24; letter-spacing:-.05em; margin-bottom:${space.small}px }
.prizes > div { width:25%; padding:0 2px }
.prizes img, .prizes .empty { display:block; width:min(74px,100%); aspect-ratio:1; margin:auto }
.prizes.wide > div { width:33.33% }
@media(max-width:340px){.prizes > div { width:33.33% }}
.play .steps { display:flex; flex-wrap:wrap; gap:0 26px; justify-content:center; margin:auto 0 0; color:${color.quiet}; font-size:${size.machine}px }
.steps span { position:relative }
.steps span+span:before { content:''; position:absolute; width:10px; height:2px; background:${color.line}; top:50%; left:-18px }
.steps [aria-current] { color:${color.ink}; font-weight:850; box-shadow:0 3px ${color.press} }
.play .detail { margin-top:${space.small}px; font-size:${size.note}px }
`
const circle = 2 * Math.PI
const teeth = 12
const arrow = 'M270 234Q240 258 204 242M218 240L203 241L206 256'
const crank = 'M67 211A49 49 0 0 1 156 225M143 217L157 226L163 210'

function Odds({ lineup, scale, urls }: { lineup: SceneItem[]; scale: number; urls: string[] }) {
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
        {lineup.map(({ id, label, sub }, i) => (
          <div key={id} role="img" aria-label={label + ' ' + sub}>
            {urls[i] ? <img src={urls[i]} alt="" /> : <div className="empty" />}
            {label}
          </div>
        ))}
      </div>
    </>
  )
}

export default function MachineStage(props: Props) {
  const { color: paint, coin, lineup, phase, fontScale } = props
  const { animate, feel, unlock, fail, roll } = useLive(props)
  const canvas = useRef<HTMLCanvasElement>(null)
  const token = useRef<HTMLCanvasElement>(null)
  const money = useRef<ReturnType<typeof mount> | null>(null)
  const machine = useRef<ReturnType<typeof mount> | null>(null)
  const angle = useRef(0)
  const [urls, setUrls] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [dropped, setDropped] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [turning, setTurning] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const waiting = phase === 'waiting'
  const ready = phase === 'ready'
  const free = coin === 'free'
  const sample = lineup[0]
  const available = loaded && !busy && !dragging && phase !== 'checking'

  useEffect(() => {
    let active = true
    async function setup() {
      const model = buildMachine(paint, sample.recipe, true)
      // 撮影台で影を焼き込む前に隠す。落ちてきた後の影は主照明が描く
      model.live.ball[0].visible = false
      const body = mount(canvas.current!, model, MACHINE_VIEW)
      machine.current = body
      body.draw()
      for (const { recipe, silhouette } of lineup) {
        const url = await toyPhoto(recipe, silhouette, Math.round(74 * devicePixelRatio))
        if (!active) return
        const image = new Image()
        image.src = url
        await image.decode()
        if (!active) return
        setUrls((all) => [...all, url])
      }
      setLoaded(true)
    }
    void setup().catch((e) => {
      if (active) fail(e)
    })
    return () => {
      active = false
      machine.current?.dispose()
    }
  }, [paint, sample.id])

  useEffect(() => {
    if (ready || !coin) return
    try {
      money.current = mount(token.current!, buildCoin(), COIN_VIEW)
      money.current.draw()
    } catch (e) {
      fail(e)
    }
    return () => {
      money.current?.dispose()
      money.current = null
    }
  }, [ready, coin])

  function position(x: number, y: number, depth: number) {
    const tokenModel = money.current
    if (!tokenModel) return
    tokenModel.turn(COIN_VIEW.yaw - 70 * depth, COIN_VIEW.pitch * (1 - depth))
    tokenModel.draw(depth > 0)
    token.current!.style.transform = `translate(${(x / 96) * 100}%,${(y / 96) * 100}%) scale(${1 - 0.42 * depth})`
  }
  function insert(x = 0, y = 0) {
    setBusy(true)
    const tilt = 0.55 * clamp(-x / 134)
    animate(
      x === 0 ? motion.insert : motion.appear,
      (t) => {
        const p = ease(t)
        position(x + (-134 - x) * p, y + (22 - y) * p - 9 * Math.sin(t * Math.PI), tilt + (1 - tilt) * p)
      },
      () => {
        feel('thud', 'coin')
        void props
          .onCoinIn()
          .catch(fail)
          .finally(() => {
            if (token.current) position(0, 0, 0)
            setBusy(false)
          })
      },
    )
  }
  function grab(e: PointerEvent) {
    if (!available || !e.isPrimary) return
    setDragging(true)
    feel('soft')
    const scale = 390 / e.currentTarget.parentElement!.clientWidth
    let x = 0,
      y = 0
    drag(
      e,
      (dx, dy) => {
        x = dx * scale
        y = dy * scale
        position(x, y, 0.55 * clamp(-x / 134))
      },
      (cancelled) => {
        setDragging(false)
        if (!cancelled && Math.hypot(x + 134, y - 22) < 45) insert(x, y)
        else {
          setBusy(true)
          animate(
            motion.appear,
            (t) => position(x * (1 - ease(t)), y * (1 - ease(t)), 0.55 * clamp(-x / 134) * (1 - t)),
            () => setBusy(false),
          )
        }
      },
    )
  }

  function drop() {
    setTurning(false)
    setDragging(false)
    setBusy(true)
    let hit = false
    const body = machine.current!
    const ball = body.model.live.ball[0]
    ball.visible = true
    roll()
    animate(
      motion.drop,
      (t) => {
        const fall = clamp(t / 0.38)
        const travel = 1 - (1 - clamp((t - 0.38) / 0.62)) ** 2
        if (!hit && fall === 1) {
          feel('thud')
          hit = true
        }
        const bounce = Math.abs(Math.sin(2.5 * Math.PI * travel)) * (1 - travel) ** 2
        ball.position.x = -21 + 36 * travel
        ball.position.y = 31 - 12 * fall ** 2 + 5 * bounce
        ball.position.z = ball.userData.home.z - 22 * (1 - fall)
        ball.rotation.z = -0.22 + 3.5 * (1 - travel)
        body.draw(t !== 1)
      },
      () => {
        setBusy(false)
        setDropped(true)
        void props.onDropped().catch(fail)
      },
    )
  }

  // 段の手前で重く、越えると次の谷へ。戻す力では軸は回らない
  function turn(value: number) {
    const units = clamp(value / circle) * teeth
    const passed = Math.floor(units) - Math.floor((angle.current / circle) * teeth)
    if (passed > 0) feel('tick')
    angle.current = Math.min(circle, value)
    const resistance = (1 - Math.cos(units * circle)) * 0.1
    machine.current!.model.live.handle[0].rotation.z = (-(units - resistance) * circle) / teeth
    machine.current!.draw(true)
  }
  function crankByHand(e: PointerEvent) {
    if (!e.isPrimary || !available) return
    setDragging(true)
    setTurning(true)
    const startAngle = angle.current
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2,
      y = e.clientY - rect.top - rect.height / 2
    let last: number | undefined = Math.hypot(x, y) > 10 ? Math.atan2(y, x) : undefined
    drag(
      e,
      (dx, dy) => {
        if (angle.current === circle) return
        if (Math.hypot(x + dx, y + dy) < 10) {
          last = undefined
          return
        }
        const next = Math.atan2(y + dy, x + dx)
        if (last !== undefined) {
          const delta = Math.atan2(Math.sin(next - last), Math.cos(next - last))
          if (delta > 0 && delta < Math.PI * 0.75) {
            const a = angle.current + delta
            turn(a > circle - 0.07 ? circle : a)
            if (angle.current === circle) drop()
          }
        }
        last = next
      },
      () => {
        setDragging(false)
        if (angle.current < circle) {
          setTurning(false)
          if (startAngle !== angle.current) machine.current!.draw()
        }
      },
    )
  }
  function action() {
    unlock()
    if (dropped) void props.onTake()
    else if (ready) {
      setBusy(true)
      setTurning(true)
      const start = angle.current
      animate(motion.turn * (1 - start / circle), (t) => turn(start + (circle - start) * ease(t)), drop)
    } else if (coin) insert()
    else void props.onShop()
  }
  const showCoin = waiting && !!coin
  const step = dropped ? 2 : ready ? 1 : 0
  const label = !loaded
    ? '品ぞろえを確認中…'
    : dropped
      ? 'カプセルを取り出す'
      : ready
        ? '取っ手をまわす'
        : !coin
          ? 'コインを買う'
          : free
            ? '無料コインを入れる'
            : 'コインを1枚入れる'
  return (
    <div className="play" style={{ height: props.height }} onPointerDownCapture={unlock}>
      <style>{css}</style>
      <section>
        <div className="cabinet" aria-hidden="true">
          <canvas ref={canvas} className="machine" />
          {loaded && !busy && !dragging && (showCoin || (ready && !dropped)) && (
            <svg viewBox="0 0 390 368" fill="none" strokeLinecap="round" strokeLinejoin="round">
              {[color.ground, color.free].map((c, i) => (
                <path key={c} d={ready ? crank : arrow} stroke={c} strokeWidth={i ? 4 : 9} />
              ))}
            </svg>
          )}
          <canvas
            ref={token}
            className="grasp coin"
            style={{ visibility: showCoin ? 'visible' : 'hidden' }}
            onPointerDown={grab}
          />
          {showCoin && !dragging && !busy && fontScale < 1.65 && (
            <>
              <div className="hint price" style={{ fontSize: size.odds * fontScale }}>
                {free ? (
                  <>
                    <i className="dot" />
                    無料
                  </>
                ) : (
                  '1枚'
                )}
              </div>
              <div className="hint" style={{ fontSize: size.note * fontScale }}>
                つまんで
                <br />
                投入口へ
              </div>
            </>
          )}
          {ready && !dropped && <div className="grasp handle" onPointerDown={crankByHand} />}
          {ready && !turning && !busy && fontScale < 1.65 && (
            <div className="hint next" style={{ fontSize: size.note * fontScale }}>
              {dropped ? (
                <>
                  下から
                  <br />
                  取り出す
                </>
              ) : (
                <>
                  右に
                  <br />
                  ひとまわし
                </>
              )}
            </div>
          )}
          {dropped && <div className="grasp outlet" onClick={() => void props.onTake()} />}
        </div>
        <Odds lineup={lineup} scale={fontScale} urls={urls} />
        <div className="steps" style={{ fontSize: size.machine * fontScale }}>
          {['入れる', 'まわす', 'あける'].map((word, i) => (
            <span key={i} aria-current={step === i ? 'step' : undefined}>
              {word}
            </span>
          ))}
        </div>
        <div aria-live="polite" className="detail" style={{ fontSize: size.note * fontScale }}>
          {phase === 'checking'
            ? 'コインを確認中…'
            : ready
              ? dropped
                ? 'ころん。出てきました。'
                : free
                  ? 'きょうの無料　手持ちは減りません'
                  : 'コインを1枚使いました'
              : free
                ? 'きょうの無料　手持ちは減りません'
                : 'コイン1枚（' + props.price + '円）'}
        </div>
        <button
          type="button"
          className="main"
          disabled={!available}
          style={{ fontSize: size.body * fontScale }}
          onClick={action}
        >
          {label}
        </button>
      </section>
    </div>
  )
}
