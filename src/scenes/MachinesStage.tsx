'use dom'

import type { DOMProps } from 'expo/dom'
import { Component, Suspense, use, type ReactNode } from 'react'
import type { Recipe } from '@/lib'
import { machinePhoto } from '@/recipe/photos'
import { color, motion, size, space } from '@/ui/theme'

/** 絵の1辺。まわりに影の余白を含む */
const PICTURE = 172

const css = `
body { margin: 0 }
.machines { display: flex; flex-wrap: wrap; row-gap: ${space.small}px; width: 100%; margin: 0; padding: 0; list-style: none; font-family: system-ui, sans-serif; font-weight: 800; line-height: 1.45 }
.machines li { flex: 0 1 max(50%, 8em); display: flex; align-items: flex-start }
.machines button { flex: 1; min-width: 0; padding: 0 ${space.small}px; border: 0; background: none; color: ${color.ink}; font: inherit; text-wrap: balance; -webkit-tap-highlight-color: transparent }
.machines button:active .picture { transform: scale(.96) }
.picture { display: block; width: min(${PICTURE}px, 100%); aspect-ratio: 1; margin: 0 auto ${-space.small}px; transition: transform ${motion.appear}ms }
.picture img { display: block; width: 100%; animation: appear ${motion.appear}ms }
@keyframes appear { from { opacity: 0 } }
@media (prefers-reduced-motion) { .picture, .picture img { transition: none; animation: none } }
`

type Props = {
  /** sample は、機械の窓に載せる品 */
  machines: { id: string; name: string; color: string; sample: Recipe }[]
  fontScale: number
  onPick: (machineId: string) => Promise<void>
  onError: (message: string) => Promise<void>
  dom?: DOMProps
}

export default function MachinesStage({ machines, fontScale, onPick, onError }: Props) {
  return (
    <Watch onError={onError}>
      <style>{css}</style>
      <ul className="machines" style={{ fontSize: size.machine * fontScale }}>
        {machines.map((machine) => (
          <li key={machine.id}>
            <button type="button" onClick={() => void onPick(machine.id)}>
              <span className="picture">
                <Suspense>
                  <Picture url={machinePhoto(machine.color, machine.sample, Math.round(PICTURE * devicePixelRatio))} />
                </Suspense>
              </span>
              {machine.name}
            </button>
          </li>
        ))}
      </ul>
    </Watch>
  )
}

function Picture({ url }: { url: Promise<string> }) {
  return <img alt="" src={use(url)} />
}

/** 描けなかったことを、画面の側へ知らせる */
class Watch extends Component<{ onError: Props['onError']; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    void this.props.onError(String(error))
  }

  render() {
    return !this.state.failed && this.props.children
  }
}
