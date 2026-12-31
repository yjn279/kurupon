import type { Look, Recipe } from '@/lib'
import { MACHINE_COLORS } from '@/recipe/machineColors'
import { color, motion, size, space } from '@/ui/theme'
import { MACHINE, MachinePicture } from './Picture'

/** 選べる機械の色 */
const PAINTS = [
  [MACHINE_COLORS.blue, '青'],
  [MACHINE_COLORS.red, '赤'],
  [MACHINE_COLORS.orange, 'オレンジ'],
  [MACHINE_COLORS.lemon, '黄'],
  [MACHINE_COLORS.mint, '青緑'],
  [MACHINE_COLORS.sky, '水色'],
  [MACHINE_COLORS.pink, '桃色'],
] as const

export const paintCss = `
.play .painted { flex:1 1 0; min-height:${MACHINE / 2}px; display:flex; align-items:center; justify-content:center; width:100% }
.painted .photo { height:100%; max-height:min(${MACHINE * 1.7}px, 92vw); margin:0 }
.paints { display:flex; justify-content:center; width:100%; padding:${space.small}px ${space.medium}px }
.play .paints button { flex:0 1 50px; padding:0; aspect-ratio:1; display:grid; place-items:center }
.paints i { width:34px; height:34px; border-radius:50%; box-shadow:inset 0 0 0 1px #12193318; transition:transform ${motion.quick}ms }
.paints [aria-checked=true] i { outline:3px solid ${color.press}; outline-offset:3px; transform:scale(.88) }
`

/** 機械の色を選ぶ */
export function Paint({ look, sample, onPaint }: { look: Look; sample: Recipe; onPaint: (color: string) => void }) {
  return (
    <section style={{ fontSize: size.machine }}>
      <div className="painted">
        <MachinePicture look={look} sample={sample} />
      </div>
      <div className="paints" role="radiogroup" aria-label="機械の色">
        {PAINTS.map(([value, name]) => (
          <button
            key={value}
            role="radio"
            aria-checked={value === look.color}
            aria-label={name}
            onClick={() => onPaint(value)}
          >
            <i style={{ background: value }} />
          </button>
        ))}
      </div>
    </section>
  )
}
