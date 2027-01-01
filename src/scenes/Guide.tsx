import { useEffect, useRef, useState } from 'react'
import { color, motion, size, space } from '@/ui/theme'

/** 何も触らずにいて、言葉が出るまで（ミリ秒） */
const PATIENCE = 3000

const css = `
.guide { position:absolute; inset:0; pointer-events:none; transition:opacity ${motion.appear}ms }
.guide g { animation:nudge ${motion.nudge}ms ease-in-out ${motion.nudges} }
@keyframes nudge { 50% { transform:var(--nudge) } }
.guide.gone { opacity:0 }
.guide p { position:absolute; translate:-50%; margin:0; padding:${space.small}px ${space.medium}px; border-radius:${size.body}px; background:${color.white}; box-shadow:0 2px 12px ${color.shade}; white-space:pre; line-height:1.3; animation:appear ${motion.appear}ms ${PATIENCE}ms backwards }
@media (prefers-reduced-motion:reduce) { .guide g { animation:none } .guide p { animation-duration:1ms } }
`

/**
 * 操作を誘う赤い印と言葉。いっぱいに重ねて置き、mark と at は view の座標で渡す。
 * 印は動いて止まり、言葉は何も触らずにいる時だけ出る。linger を渡すと、その長さの後に薄れて消える
 */
export function Guide({
  view,
  mark,
  move,
  origin = [0, 0],
  words,
  at,
  fontSize,
  linger,
  onGone,
}: {
  view: [width: number, height: number]
  /** 印の形。SVG の path */
  mark: string
  /** 誘う向き。印が行って戻る先の transform */
  move: string
  /** move の回る中心 */
  origin?: [x: number, y: number]
  words: string
  /** 言葉の上の辺の中央 */
  at: [x: number, y: number]
  fontSize: number
  /** 薄れ始めるまで（ミリ秒） */
  linger?: number
  onGone?: () => void
}) {
  /** 画面に触れた回数。触れるたびに、言葉を待ち直す */
  const [touches, setTouches] = useState(0)
  useEffect(() => {
    const touch = () => setTouches((n) => n + 1)
    document.addEventListener('pointerdown', touch, true)
    return () => document.removeEventListener('pointerdown', touch, true)
  }, [])
  const [gone, setGone] = useState(false)
  const leave = useRef(onGone)
  leave.current = onGone
  // 動きを止める設定の画面でも消えるように、時間で切り替える
  useEffect(() => {
    if (linger === undefined) return
    const timer = setTimeout(() => {
      setGone(true)
      leave.current?.()
    }, linger)
    return () => clearTimeout(timer)
  }, [linger])
  return (
    <div className={gone ? 'guide gone' : 'guide'}>
      <style>{css}</style>
      <svg viewBox={`0 0 ${view[0]} ${view[1]}`} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <g style={{ '--nudge': move, transformOrigin: `${origin[0]}px ${origin[1]}px` } as object}>
          <path d={mark} stroke={color.white} strokeWidth="9" />
          <path d={mark} stroke={color.free} strokeWidth="4" />
        </g>
      </svg>
      <p key={touches} style={{ left: `${(100 * at[0]) / view[0]}%`, top: `${(100 * at[1]) / view[1]}%`, fontSize }}>
        {words}
      </p>
    </div>
  )
}
