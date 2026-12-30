'use dom'

import type { Recipe } from '@/lib'
import { machinePhoto } from '@/recipe/photos'
import { color, motion, photoCss, size, space } from '@/ui/theme'
import type { Common } from './live'
import { Picture, Pictures } from './Picture'

/** 絵の1辺。まわりに影の余白を含む */
const PICTURE = 172

const css = `
${photoCss}
.machines { display: flex; flex-wrap: wrap; row-gap: 2px; width: 100%; margin: 0; padding: 0; list-style: none; font-family: system-ui, sans-serif; font-weight: 800; line-height: 1.45 }
.machines li { flex: 0 1 max(50%, 8em); display: flex; align-items: flex-start }
.machines button { flex: 1; min-width: 0; padding: 0 ${space.small}px; border: 0; background: none; color: ${color.ink}; font: inherit; text-wrap: balance; -webkit-tap-highlight-color: transparent }
.machines button:active .photo { transform: scale(.96) }
.machines .photo { width: min(${PICTURE}px, 100%); margin-bottom: ${-space.small}px; transition: transform ${motion.appear}ms }
`

type Props = Omit<Common, 'height'> & {
  /** sample は、機械の窓に載せる品 */
  machines: { id: string; name: string; color: string; sample: Recipe }[]
  onPick: (machineId: string) => Promise<void>
}

export default function MachinesStage({ machines, fontScale, drawing, onPick, onError }: Props) {
  return (
    <Pictures drawing={drawing} onError={onError}>
      <style>{css}</style>
      <ul className="machines" style={{ fontSize: size.machine * fontScale }}>
        {machines.map((machine) => (
          <li key={machine.id}>
            <button type="button" onClick={() => void onPick(machine.id)}>
              <Picture url={machinePhoto(machine.color, machine.sample, Math.round(PICTURE * devicePixelRatio))} />
              {machine.name}
            </button>
          </li>
        ))}
      </ul>
    </Pictures>
  )
}
