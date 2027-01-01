import type { Look, Recipe } from '@/lib'
// DOM の部品は、サーバーの呼び出しを含まない所から取る
import { SHAPES } from '@/lib/model'
import { CAPSULE_PAINTS, MACHINE_PAINTS, SHAPE_NAMES } from '@/recipe/looks'
import { MACHINE_COLORS } from '@/recipe/machineColors'
import { color, motion, size, space } from '@/ui/theme'
import { MACHINE, MachinePicture } from './Picture'

/** 形を選ぶ絵の1辺 */
const SHAPE = 68
/** 形を選ぶ絵の色。選んだ色では描き直さないので、色を押して描くのは大きい絵の1枚だけ */
const PLAIN = MACHINE_COLORS.steel

// 色の丸は2列ある。機械の色は角の丸い四角、カプセルの色は合わせ目のある丸で見分ける
export const paintCss = `
.play .painted { flex:1 1 0; min-height:${SHAPE + 6}px; display:flex; align-items:center; justify-content:center; width:100% }
.painted .photo { height:100%; max-height:min(${MACHINE * 1.7}px, 92vw); margin:0 }
.picks { display:flex; justify-content:center; width:100%; padding:0 4px }
.play .picks button { flex:0 1 50px; min-width:0; height:44px; padding:0; display:grid; place-items:center }
.play .shapes button { flex:0 1 ${SHAPE + space.medium}px; height:auto }
.shapes .photo { width:${SHAPE}px; border-radius:${space.medium}px }
.shapes [aria-checked=true] .photo { box-shadow:inset 0 0 0 3px ${color.press} }
.picks i { width:32px; height:32px; box-shadow:inset 0 0 0 1px #12193318; transition:transform ${motion.quick}ms }
.body-paints i { border-radius:9px }
.capsule-paints i { border-radius:50%; background-image:linear-gradient(transparent 46%, #ffffffcc 46% 56%, #12193326 56%) }
.picks [aria-checked=true] i { outline:3px solid ${color.press}; outline-offset:3px; transform:scale(.88) }
`

type Props = { look: Look; sample: Recipe; onPaint: (change: Partial<Look>) => void }

/** 機械の形、機械の色、カプセルの色を選ぶ */
export function Paint({ look, sample, onPaint }: Props) {
  const colors = (
    key: 'color' | 'capsuleColor',
    kind: string,
    group: string,
    paints: readonly (readonly [string, string])[],
  ) => (
    <div className={`picks ${kind}`} role="radiogroup" aria-label={group}>
      {paints.map(([value, name]) => (
        <button
          key={value}
          role="radio"
          aria-checked={value === look[key]}
          aria-label={name}
          onClick={() => onPaint({ [key]: value })}
        >
          <i style={{ backgroundColor: value }} />
        </button>
      ))}
    </div>
  )
  return (
    <section style={{ fontSize: size.machine }}>
      <div className="painted">
        <MachinePicture look={look} sample={sample} />
      </div>
      <div className="picks shapes" role="radiogroup" aria-label="形">
        {SHAPES.map((shape) => (
          <button
            key={shape}
            role="radio"
            aria-checked={shape === look.shape}
            aria-label={SHAPE_NAMES[shape]}
            onClick={() => onPaint({ shape })}
          >
            <MachinePicture look={{ color: PLAIN, capsuleColor: PLAIN, shape }} sample={sample} size={SHAPE} />
          </button>
        ))}
      </div>
      {colors('color', 'body-paints', '機械の色', MACHINE_PAINTS)}
      {colors('capsuleColor', 'capsule-paints', 'カプセルの色', CAPSULE_PAINTS)}
    </section>
  )
}
