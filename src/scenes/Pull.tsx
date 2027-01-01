import type { PointerEvent, ReactNode, RefObject } from 'react'
import { color, motion, space } from '@/ui/theme'
import { drag } from './live'

/** 指を離した時に、これだけ下へ引いていれば決まる */
const FAR = 40
/** これより指が動かなければ、タップ */
const TAP = 5

const css = `
.pull { display:flex; flex-direction:column; align-items:center; padding:0 ${space.small}px; min-height:44px; justify-content:center; word-break:keep-all; color:${color.quiet}; font-weight:700; touch-action:none; cursor:grab; -webkit-touch-callout:none; -webkit-tap-highlight-color:transparent; transition:translate ${motion.rise}ms }
.pull::before { content:''; width:38px; height:5px; margin-bottom:6px; border-radius:3px; background:${color.line} }
.pull i { width:10px; height:10px; margin:-2px 0 2px; border-right:3px solid; border-bottom:3px solid; rotate:45deg }
`

/** 下へ引いて決める所。follow は、いっしょに下がる物。タップでは決まらず、引く向きを見せる */
export function Pull({
  children,
  onPull,
  follow,
  fontSize,
}: {
  children: ReactNode
  onPull: () => void
  follow?: RefObject<HTMLElement | null>
  fontSize: number
}) {
  function grab(e: PointerEvent) {
    if (!e.isPrimary) return
    const moving = [e.currentTarget as HTMLElement, ...(follow ? [follow.current!] : [])]
    const shift = (y: number) => {
      for (const element of moving) element.style.translate = `0 ${y}px`
    }
    let down = 0
    let moved = false
    drag(
      e,
      (dx, dy) => {
        moved ||= Math.hypot(dx, dy) >= TAP
        down = dy
        for (const element of moving) element.style.transition = 'none'
        shift(Math.max(0, Math.min(dy, 2 * FAR)))
      },
      (cancelled) => {
        for (const element of moving) element.style.transition = `translate ${motion.rise}ms`
        shift(0)
        if (cancelled) return
        if (down >= FAR) onPull()
        else if (!moved)
          moving[0].animate([{ translate: '0 0' }, { translate: `0 ${FAR / 2}px` }, { translate: '0 0' }], motion.touch)
      },
    )
  }
  return (
    <div className="pull" style={{ fontSize }} onPointerDown={grab}>
      <style>{css}</style>
      {children}
      <i />
    </div>
  )
}
