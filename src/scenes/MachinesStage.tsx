'use dom'

import type { Recipe } from '@/lib'
import { color, motion, photoCss, size, space } from '@/ui/theme'
import { useLive, type Common } from './live'
import { MACHINE, MachinePicture, Pictures } from './Picture'

const css = `
${photoCss}
.machines { display: flex; flex-wrap: wrap; row-gap: 2px; width: 100%; margin: 0; padding: 0; list-style: none; font-family: system-ui, sans-serif; font-weight: 800; line-height: 1.45 }
.machines li { flex: 0 1 max(50%, 8em); display: flex; align-items: flex-start }
.machines button { flex: 1; min-width: 0; padding: 0 ${space.small}px; border: 0; background: none; color: ${color.ink}; font: inherit; text-wrap: balance; -webkit-tap-highlight-color: transparent }
.machines button:active .photo { transform: scale(.96) }
.machines .photo { width: min(${MACHINE}px, 100%); margin-bottom: ${-space.small}px; transition: transform ${motion.appear}ms }
.machines small { display: block; color: ${color.quiet}; font-size: .88em }
.machines .call { color: ${color.press} }
`

type Props = Omit<Common, 'height'> & {
  /** sample は、機械の窓に載せる品。note は、名前の下に添える言葉。call は、それが次にできること */
  machines: { id: string; name: string; color: string; sample: Recipe; note?: string; call?: boolean }[]
  onPick: (machineId: string) => Promise<void>
}

export default function MachinesStage(props: Props) {
  const { machines, fontScale, drawing, onPick, onError } = props
  // 高さは中身に合わせるので、持たない
  const { feel, fail, touched } = useLive({ ...props, height: 0 })
  return (
    <Pictures drawing={drawing} onError={onError}>
      <style>{css}</style>
      <ul className="machines" style={{ fontSize: size.machine * fontScale }} {...touched}>
        {machines.map((machine) => (
          <li key={machine.id}>
            <button
              type="button"
              onClick={() => {
                feel('soft')
                void onPick(machine.id).catch(fail)
              }}
            >
              <MachinePicture color={machine.color} sample={machine.sample} />
              {machine.name}
              {machine.note && <small className={machine.call ? 'call' : undefined}>{machine.note}</small>}
            </button>
          </li>
        ))}
      </ul>
    </Pictures>
  )
}
