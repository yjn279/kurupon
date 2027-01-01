'use dom'

import type { Ref } from 'react'
import type { Look, Recipe } from '@/lib'
import type { TiltHandle } from '@/recipe/tilt'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space, stageCss } from '@/ui/theme'
import { Hand, handCss, type HandView } from './Hand'
import { useLive, type Common } from './live'
import { Paint, paintCss } from './Paint'
import { CapsulePicture, ItemPicture, MACHINE, MachinePicture, Pictures } from './Picture'

/** 機械の中の席。品か、言葉を渡したカプセルが着く */
type Seat = { id: string; label: string; sub: string } & (
  { item: SceneItem } | { capsule: { lively: boolean; ready: boolean } }
)

type Props = Common & {
  /** 端末の傾き。中の品の部品が受け取る */
  ref?: Ref<TiltHandle>
  look: Look
  /** 機械の窓に載せる品 */
  sample: Recipe
  /** 手に取っている物。無ければ、機械と席を並べて見せる */
  hand?: HandView & { id: string }
  /** カプセルから品が出た */
  onBorn: () => Promise<void>
  /** 色と形を選んでいる */
  painting: boolean
  title: string
  lead: string
  /** 運営からの伝言 */
  note?: string
  odds: string
  seats: Seat[]
  /** 空けて見せる席の数 */
  vacant: number
  editable: boolean
  onPaint: (change: Partial<Look>) => Promise<void>
  /** 名前と色と形を直す */
  onDress: () => Promise<void>
  /** 手に取った品を下へ引いて、機械へ。名前と言葉のタップも、品の部品へそのまま渡る */
  onPull?: () => Promise<void>
  pullWords?: string
  onName?: () => Promise<void>
  onWords?: () => Promise<void>
  /** 機械の絵を押してまわす。並んでいる機械だけ */
  onSpin?: () => Promise<void>
  onPick: (seatId: string) => Promise<void>
  /** 品を消す。直せる機械の、並びの品だけ */
  onRemove: (itemId: string) => Promise<void>
  onAdd?: () => Promise<void>
}

const css =
  stageCss +
  handCss +
  paintCss +
  `
@keyframes munch { 0%, 62%, 100% { transform:none } 70% { transform:translateY(-4px) rotate(-7deg) } 78% { transform:rotate(6deg) } 86% { transform:translateY(-3px) rotate(-5deg) } 94% { transform:rotate(3deg) } }
.play .shopfront { display:flex; align-items:center; width:100%; padding:0 ${space.side}px 0 ${space.small}px; text-align:left }
.shopfront > .photo, .shopfront > .spin { flex:0 1 min(${MACHINE}px, 45%) }
.play .shopfront .spin { padding:0; text-align:center }
.spin .photo { width:100% }
.shopfront > div { flex:1; min-width:0; word-break:keep-all }
.play h1 { margin:0; white-space:pre-line; font-weight:700; line-height:1.3; letter-spacing:-1px }
.play .shopfront p { margin:0; padding:${space.small}px 0 0; white-space:pre-line }
.play .message { width:100%; margin:0; padding:${space.medium}px ${space.side}px; border-top:1px solid ${color.line}; text-align:left; white-space:pre-line }
.message small { display:block; color:${color.quiet}; font-size:.88em }
.play .odds { width:100%; border-top:1px solid ${color.line}; padding:${space.medium}px ${space.medium}px ${space.small}px }
.play .seats { display:flex; flex-wrap:wrap; justify-content:center; width:100%; margin:0; padding:0 ${space.small}px ${space.large}px; list-style:none; line-height:1.3 }
.seats li { position:relative; width:25% }
/* 消すボタンは品の上に置き、品を押す範囲と重ねない */
.seats.editable li { padding-top:44px }
.play .remove { position:absolute; top:0; right:0; width:44px; height:44px; padding:0 }
.remove span { display:block; width:24px; height:24px; margin:auto; border:2px solid ${color.line}; border-radius:50%; background:${color.white}; color:${color.quiet}; font-size:18px; font-weight:400; line-height:19px }
.wide .seats li { width:33.33% }
.play .wide .shopfront > .photo, .play .wide .shopfront > .spin { flex-basis:32% }
.play .wide .message, .play .wide .odds { padding-block:4px }
.play .wide .shopfront p { padding-top:0 }
.play .seat { width:100%; padding:0 6px ${space.small}px; color:${color.ink}; font-size:inherit; font-weight:600; letter-spacing:-.04em }
.seat .place { display:block; position:relative; width:min(92px,100%); aspect-ratio:1; margin:auto; transition:transform ${motion.appear}ms }
.seat:active .place { transform:translateY(-6px) }
.seat small { display:block; color:${color.press}; font-size:.92em }
.seat .ready { color:${color.press} }
.seat .lively .photo { animation:munch 1.8s infinite; transform-origin:50% 88% }
.empty .place::before { content:''; position:absolute; left:14%; right:14%; bottom:12%; height:26%; border:2px solid ${color.line}; border-radius:50% }
.play .plus { display:block; position:absolute; inset:0; font-size:34px; font-weight:400; line-height:1.9; color:${color.press} }
@media (prefers-reduced-motion) { .play *, .play *::before { transition:none !important; animation:none !important } }
`

export default function MakeStage(props: Props) {
  const { hand, painting, fontScale, title, lead, note, odds, seats, vacant, editable, sample } = props
  const { feel, fail, touched } = useLive(props)
  const tap = (work: Promise<void>) => {
    feel('soft')
    void work.catch(fail)
  }
  /** 機械の絵を押してすること */
  const touch = props.onSpin
    ? { words: 'タップでまわす', run: props.onSpin }
    : editable
      ? { words: '名前と色と形', run: props.onDress }
      : undefined
  return (
    <Pictures drawing={props.drawing} onError={props.onError}>
      <style>{css}</style>
      {hand ? (
        <Hand key={hand.id} {...props} {...hand} dom={undefined} />
      ) : (
        <div className="play" style={{ height: props.height }} {...touched}>
          {painting ? (
            <Paint look={props.look} sample={sample} onPaint={(change) => tap(props.onPaint(change))} />
          ) : (
            <section className={fontScale > 1.1 ? 'wide' : undefined} style={{ fontSize: size.note * fontScale }}>
              <div className="shopfront">
                {touch ? (
                  <button className="spin" onClick={() => tap(touch.run())}>
                    <MachinePicture look={props.look} sample={sample} />
                    {touch.words}
                  </button>
                ) : (
                  <MachinePicture look={props.look} sample={sample} />
                )}
                <div>
                  {/* 機械の横に収まる大きさにとどめる */}
                  <h1 style={{ fontSize: `min(${size.title}px, 6.6vw)` }}>{title}</h1>
                  <p>{lead}</p>
                </div>
              </div>
              {note && (
                <p className="message" style={{ fontSize: size.machine * fontScale }}>
                  <small>運営からの伝言</small>
                  {note}
                </p>
              )}
              <div className="odds" style={{ fontSize: size.odds * fontScale }}>
                {odds}
              </div>
              <ul className={editable ? 'seats editable' : 'seats'}>
                {seats.map((seat) => (
                  <li key={seat.id}>
                    <button
                      className="seat"
                      aria-label={[seat.label, seat.sub].join(' ')}
                      onClick={() => tap(props.onPick(seat.id))}
                    >
                      {'item' in seat ? (
                        <span className="place">
                          <ItemPicture item={seat.item} />
                        </span>
                      ) : (
                        <span className={seat.capsule.lively ? 'place lively' : 'place'}>
                          <CapsulePicture color={props.look.capsuleColor} />
                        </span>
                      )}
                      <span className={'capsule' in seat && seat.capsule.ready ? 'ready' : undefined}>
                        {seat.label}
                      </span>
                      {seat.sub && <small>{seat.sub}</small>}
                    </button>
                    {editable && 'item' in seat && (
                      <button
                        className="remove"
                        aria-label={`${seat.label}を消す`}
                        onClick={() => tap(props.onRemove(seat.id))}
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    )}
                  </li>
                ))}
                {Array.from({ length: vacant }, (_, i) => (
                  <li key={i}>
                    {i === 0 && props.onAdd ? (
                      <button className="seat empty" aria-label="空いた席" onClick={() => tap(props.onAdd!())}>
                        <span className="place">
                          <span className="plus">＋</span>
                        </span>
                        つくる
                      </button>
                    ) : (
                      <div className="seat empty">
                        <span className="place" />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Pictures>
  )
}
