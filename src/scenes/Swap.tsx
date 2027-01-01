import { useEffect, useRef } from 'react'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space } from '@/ui/theme'
import type { useLive } from './live'
import { Heart, ItemPicture, PICTURE } from './Picture'

export type SwapView = {
  /** 交換の番号 */
  id: string
  give: SceneItem
  get: SceneItem
  title: string
  /** 取り返しのつかないことを、強く伝える */
  warning?: string
  note: string
  /** 下の大きなボタンの言葉 */
  action: string
  busy: boolean
  /** 入れ替わった後。もらった品だけが残る */
  done: boolean
}

type Props = Omit<SwapView, 'id'> & {
  fontScale: number
  reduceMotion: boolean
  /** 下の移動に隠れる高さ */
  under?: number
  feel: ReturnType<typeof useLive>['feel']
  onAction: () => void
  /** 渡すと、左上に戻る丸を出す。上の帯に「戻る」の無い画面で使う */
  onBack?: () => void
}

/** 品を並べる画面に共通の見た目 */
export const listCss = `
.play h1 { margin:0; word-break:keep-all; font-weight:700; line-height:1.3; letter-spacing:-1px }
.play p { margin:0; word-break:keep-all; padding:${space.small}px ${space.side}px; white-space:pre-line }
.play .top { width:100%; padding:0 ${space.side}px; text-align:left }
.play .top p { padding:${space.small}px 0 0 }
.pair { display:grid; grid-template-columns:1fr ${size.button}px 1fr; align-items:center; width:100%; padding:0 ${space.small}px; line-height:1.35 }
.side { min-width:0; align-self:start }
.side .photo { max-width:${PICTURE}px }
/* ほしい品の印は、品の形で位置が変わらないように、名前の横に置く */
.side svg.heart { display:inline; position:static; width:1em; height:1em; margin-right:.25em; vertical-align:-.1em; fill:${color.free} }
.side small { display:flex; justify-content:center; white-space:nowrap; color:${color.quiet}; font-size:.88em }
.play .arrows { position:static; width:${size.button}px; height:${size.button}px; border-radius:50% }
.swap { position:absolute; inset:0; z-index:9; background:${color.ground}; animation:appear ${motion.appear}ms }
.play button.leave { position:absolute; z-index:1; top:0; left:${space.side}px; width:44px; height:44px; padding:0; border-radius:50%; background:${color.white} }
.leave::before { content:''; position:absolute; top:16px; left:18px; width:11px; height:11px; border-left:2px solid ${color.ink}; border-bottom:2px solid ${color.ink}; rotate:45deg }
/* タブの画面は上の帯が無いので、戻る丸の分だけ見出しを下げる */
.tab .swap h1 { margin-top:44px }
/* 低い画面や大きい文字では、言葉を残して絵を縮める */
.swap .scroll { container-type:size; display:flex; flex-direction:column; align-items:center; padding-top:${space.medium}px }
.swap .photo { max-width:min(${PICTURE}px, 50cqh - 56px) }
.swap .pair { margin:auto 0 }
@container (max-height:390px) {
  .swap .side { font-size:clamp(${size.note / size.body}em, 6cqh, 1em); line-height:1.24 }
}
.swap .foot { padding:0 }
/* 画面を切り替える帯のすぐ上に置くとき */
.tab .foot:has(.main) { padding-bottom:${space.side}px }
.swap .foot b { display:block; margin-bottom:${space.small}px; font-weight:700; font-size:1.2em; line-height:1.3 }
@media (prefers-reduced-motion) { .play * { transition:none !important; animation:none !important } }
`

/** 行き違う2本の矢印。押せる所だけ、青い丸に載せる */
export function Arrows({
  live,
  stroke = live ? color.onPress : color.line,
}: {
  live?: boolean
  stroke?: string
}) {
  return (
    <svg
      className="arrows"
      viewBox="0 0 56 56"
      fill="none"
      stroke={stroke}
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ background: live ? color.press : 'none' }}
      aria-hidden="true"
    >
      <path d="M16 23H40L33 16M40 34H16L23 41" />
    </svg>
  )
}

export function Side({ item, note }: { item: SceneItem; note?: string }) {
  return (
    <span className="side">
      {note && <small>{note}</small>}
      <ItemPicture item={item}>{null}</ItemPicture>
      {item.wanted && <Heart on />}
      {item.label}
      <small>{item.sub}</small>
    </span>
  )
}

/** 出す物ともらう物を見せて、確かめる。済んだら、その場で行き違う */
export function Swap(props: Props) {
  const { give, get, title, warning, note, action, busy, done, fontScale, reduceMotion, feel } = props
  const pair = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!done) return
    feel('pop')
    const [left, , right] = pair.current!.children
    const timing = {
      duration: reduceMotion ? motion.quick : motion.swap,
      easing: 'ease-in-out',
      fill: 'forwards',
    } as const
    const box = right.getBoundingClientRect()
    const title = pair.current!.previousElementSibling!.getBoundingClientRect()
    const area = pair.current!.parentElement!.getBoundingClientRect()
    const aside = pair.current!.clientWidth / 2 - (box.left + box.width / 2)
    // 上下の空きに収まるところまで大きくする
    const room = Math.max(0, Math.min(box.top - title.bottom, area.bottom - box.bottom))
    const grow = Math.min(1.3, 1 + (room * 2) / box.height)
    left.animate([{}, { transform: 'translateX(70%) scale(.7)', opacity: 0 }], timing)
    right.animate([{}, { transform: `translateX(${aside}px) scale(${grow})` }], timing)
  }, [done])
  return (
    <div className="play column swap" role="dialog" aria-label={title} style={{ paddingBottom: props.under }}>
      {props.onBack && (
        <button className={busy ? 'leave wait' : 'leave'} aria-label="もどる" disabled={busy} onClick={props.onBack} />
      )}
      <div className="scroll">
        <h1 style={{ fontSize: size.title * fontScale }}>{title}</h1>
        <div ref={pair} className="pair" style={{ fontSize: size.body * fontScale }}>
          <Side item={give} note="出す品" />
          <span style={{ visibility: done ? 'hidden' : 'visible' }}>
            <Arrows stroke={color.ink} />
          </span>
          <Side item={get} note={done ? 'きょうから、うちの子' : 'もらう品'} />
        </div>
      </div>
      <div className="foot" style={{ fontSize: size.machine * fontScale }}>
        <p>
          {warning && <b>{warning}</b>}
          {note}
        </p>
        <button
          className={busy ? 'main wait' : 'main'}
          style={{ fontSize: size.body * fontScale }}
          disabled={busy}
          onClick={props.onAction}
        >
          {action}
        </button>
      </div>
    </div>
  )
}
