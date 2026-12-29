'use dom'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { buildCapsule, CAPSULE_VIEW, marker } from '@/recipe/machine'
import { buildToy, type Toy } from '@/recipe/model'
import { TOY_VIEW } from '@/recipe/studio'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space, stageCss } from '@/ui/theme'
import { clamp, drag, ease, mount, useLive, type Common } from './live'

type Props = Common & {
  capsuleColor: string | null
  item: SceneItem | null
  making: boolean
  secret?: boolean
  onTwisted: () => Promise<void>
  onAgain?: () => Promise<void>
  onShelf?: () => Promise<void>
}
const css =
  stageCss +
  `
.play .question { font-weight:850; line-height:1.3; margin:auto ${space.side}px; padding:${space.medium}px 0 }
.play .inHand { width:100%; aspect-ratio:1; position:relative; margin:auto }
.inHand .grasp { inset:7%; border-radius:50% }
.play .explain { margin:0 ${space.side}px auto; padding-bottom:${size.button}px }
.play .choices { display:flex; flex-wrap:wrap; justify-content:center; gap:0 ${space.medium}px; margin-top:auto }
.play .rare { display:block; color:${color.press}; margin-bottom:${space.small}px; font-size:.55em }
.play .turn { font-size:inherit }
`

export default function ItemStage(props: Props) {
  const { item, capsuleColor, reduceMotion, fontScale, secret, making } = props
  const { stop, animate, feel, fail, unlock } = useLive(props)
  const shell = useRef<HTMLCanvasElement>(null)
  const prize = useRef<HTMLCanvasElement>(null)
  const capsule = useRef<ReturnType<typeof mount> | null>(null)
  const toy = useRef<ReturnType<typeof mount<Toy>> | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [dragging, setDragging] = useState(false)
  const direction = useRef({ ...TOY_VIEW })
  const twisting = useRef(0)
  const waiting = !!capsuleColor && !revealed
  const locked = busy || !loaded || dragging
  useEffect(() => {
    if (!capsuleColor || item) return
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

  function twist(t: number, still = false) {
    const cap = capsule.current!
    cap.model.live.lid[0].rotateY(((twisting.current - t) * 22 * Math.PI) / 180)
    twisting.current = t
    cap.draw(!still)
  }
  function open(from = 0) {
    setBusy(true)
    animate(
      Math.max(motion.quick, motion.twist * (1 - from)),
      (t) => twist(from + (1 - from) * ease(t)),
      () => {
        feel('tick')
        void props.onTwisted().catch(fail)
      },
    )
  }
  function twistByHand(e: PointerEvent) {
    if (locked || !e.isPrimary) return
    setDragging(true)
    feel('soft')
    const width = e.currentTarget.clientWidth
    drag(
      e,
      (dx, dy) => twist(clamp((-dx - 0.22 * dy) / (0.25 * width))),
      (cancel) => {
        setDragging(false)
        const start = twisting.current
        if (!cancel && start >= 0.82) open(start)
        else {
          setBusy(true)
          animate(
            motion.appear,
            (t) => twist(start * (1 - ease(t)), t === 1),
            () => setBusy(false),
          )
        }
      },
    )
  }

  useEffect(() => {
    if (!item) {
      setRevealed(false)
      return
    }
    let active = true
    const timer = setTimeout(
      () => {
        if (!active) return
        try {
          const current = mount(prize.current!, buildToy(item.recipe, { silhouette: item.silhouette }), TOY_VIEW)
          toy.current = current
          direction.current = { ...TOY_VIEW }
          current.draw()
          const cap = capsule.current
          const show = () => {
            setRevealed(true)
            if (cap || making) feel('pop', secret ? 'secret' : 'pop')
            if (!reduceMotion) {
              prize.current!.animate(
                [{ transform: 'scale(.52)' }, { transform: 'scale(1.035)', offset: 0.68 }, { transform: 'scale(1)' }],
                { duration: motion.reveal, easing: 'ease-out' },
              )
            }
          }
          const finish = () => {
            if (cap) {
              cap.dispose()
              capsule.current = null
            }
            setLoaded(true)
            setBusy(false)
          }
          if (!cap || reduceMotion) {
            show()
            finish()
            return
          }
          const { lid, base } = cap.model.live
          let visible = false
          animate(
            motion.split,
            (t) => {
              // 上下の縁が画面から切れないように、開きながら奥へ引く
              const gap = ease(t)
              const fade = ease(clamp((t - 0.34) / 0.38))
              shell.current!.style.opacity = String(1 - fade)
              if (fade < 1) {
                for (const half of [lid[0], base[0]]) {
                  const sign = half === lid[0] ? 1 : -1
                  half.position.copy(half.userData.home)
                  half.position.y += sign * gap * 29
                  half.position.x += sign * gap * 7
                  half.scale.setScalar(1 - gap * 0.48)
                }
                cap.draw(true)
              }
              if (t >= 0.42 && !visible) {
                visible = true
                show()
              }
            },
            finish,
          )
        } catch (e) {
          fail(e)
        }
      },
      capsule.current ? motion.hold : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
      stop()
      toy.current?.dispose()
      toy.current = null
    }
  }, [item?.id])

  function rotate(dx: number, dy: number, still = false) {
    const view = direction.current
    view.yaw -= dx
    view.pitch = Math.max(-85, Math.min(85, view.pitch + dy))
    toy.current!.model.react(0)
    toy.current!.turn(view.yaw, view.pitch)
    toy.current!.draw(!still)
  }
  /** 反応の途中の姿。0.5 で押し切り、0 と 1 で元に戻る */
  function pose(progress: number, still = progress === 1) {
    toy.current!.model.react(progress)
    toy.current!.draw(!still)
  }
  function react() {
    const { touch } = item!.recipe
    if (touch === 'press') feel('tick', 'press')
    else feel(touch === 'flash' ? 'pop' : 'soft')
    if (reduceMotion) {
      if (touch === 'rock' || touch === 'hop') return
      pose(0.5)
    }
    let swings = 0
    animate(
      motion.touch,
      (t) => {
        pose(t)
        // 揺れて足元に戻るたびに、床が鳴る
        const passed = Math.floor(3.5 * t + 0.5)
        if (touch === 'rock' && passed > swings && t < 1) feel('soft')
        swings = passed
      },
      () => {
        if (touch === 'hop') feel('pop', 'tick')
      },
    )
  }
  /** 押せる品は、指を置いている間だけ押し込まれる */
  function press() {
    feel('tick', 'press')
    animate(motion.quick, (t) => pose(t / 2, t === 1))
  }
  function release() {
    feel('soft', 'tick')
    animate(motion.press, (t) => pose(0.5 + t / 2))
  }
  function turnByHand(e: PointerEvent) {
    if (locked || !e.isPrimary) return
    stop()
    setDragging(true)
    let x = 0,
      y = 0,
      vx = 0,
      vy = 0,
      at = performance.now(),
      moved = false,
      held = false
    const hold = setTimeout(() => {
      if (item!.recipe.touch !== 'press') return
      held = true
      press()
    }, motion.press)
    drag(
      e,
      (dx, dy) => {
        if (held || (!moved && Math.hypot(dx, dy) < 5)) return
        clearTimeout(hold)
        moved = true
        const now = performance.now()
        const scale = Math.min(2, 24 / Math.max(1, now - at))
        vx = (dx - x) * scale
        vy = (dy - y) * scale
        rotate((dx - x) * 0.72, (dy - y) * 0.72)
        x = dx
        y = dy
        at = now
      },
      (cancel) => {
        clearTimeout(hold)
        setDragging(false)
        if (held) {
          release()
          return
        }
        if (!moved && !cancel) {
          react()
          return
        }
        if (reduceMotion || cancel || performance.now() - at > 100) {
          rotate(0, 0, true)
          return
        }
        let last = 0
        animate(motion.coast, (t) => {
          const p = 1 - (1 - t) ** 3
          rotate(vx * (p - last) * 3, vy * (p - last) * 3, t === 1)
          last = p
        })
      },
    )
  }
  const body = { fontSize: size.body * fontScale }
  return (
    <div className="play" style={{ height: props.height }} onPointerDownCapture={unlock}>
      <style>{css}</style>
      <section>
        <div
          className="question"
          role="heading"
          aria-level={2}
          aria-live="polite"
          style={{ fontSize: size.reveal * fontScale }}
        >
          {revealed && secret && <span className="rare">シークレット</span>}
          {revealed ? item?.label : making ? 'ただいま成形中…' : waiting ? 'なにが出る？' : ''}
        </div>
        {/* 低い画面では、下のボタンが見えるところまで縮める */}
        <div
          className="inHand"
          aria-hidden="true"
          style={{ maxWidth: capsuleColor ? undefined : props.height - 110 * fontScale }}
        >
          <canvas ref={shell} style={{ visibility: revealed && (!busy || reduceMotion) ? 'hidden' : 'visible' }} />
          <canvas ref={prize} style={{ visibility: revealed ? 'visible' : 'hidden' }} />
          {waiting && loaded && !busy && !dragging && (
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
          {(waiting || revealed) && <div className="grasp" onPointerDown={waiting ? twistByHand : turnByHand} />}
        </div>
        {waiting ? (
          <>
            <div className="explain" style={body}>
              三角をそろえる
            </div>
            <button
              className="main"
              style={body}
              disabled={locked}
              onClick={() => {
                unlock()
                open()
              }}
            >
              ひねってあける
            </button>
          </>
        ) : (
          revealed && (
            <>
              {item?.sub && <div style={{ fontSize: size.note * fontScale }}>{item.sub}</div>}
              <div className="choices" style={body}>
                <button
                  className="turn"
                  disabled={locked}
                  onClick={() => {
                    stop()
                    rotate(45, 0, true)
                  }}
                >
                  回して見る
                </button>
                <button
                  className="turn"
                  disabled={locked}
                  onClick={() => {
                    unlock()
                    stop()
                    react()
                  }}
                >
                  さわる
                </button>
              </div>
              {props.onAgain && (
                <button className="main" style={body} onClick={() => void props.onAgain!()}>
                  もう一度まわす
                </button>
              )}
              {props.onShelf && (
                <button style={body} onClick={() => void props.onShelf!()}>
                  たなへ
                </button>
              )}
            </>
          )
        )}
      </section>
    </div>
  )
}
