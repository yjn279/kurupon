'use dom'

import type { Look, Recipe } from '@/lib'
import { stageCss } from '@/ui/theme'
import { useLive, type Common } from './live'
import { Paint, paintCss } from './Paint'
import { Pictures } from './Picture'

type Props = Common & {
  look: Look
  sample: Recipe
  onPaint: (change: Partial<Look>) => Promise<void>
}

/** 作り始める機械の見た目を選ぶ */
export default function PaintStage(props: Props) {
  const { feel, fail, touched } = useLive(props)
  return (
    <Pictures drawing={props.drawing} onError={props.onError}>
      <style>{stageCss + paintCss}</style>
      <div className="play" style={{ height: props.height }} {...touched}>
        <Paint
          look={props.look}
          sample={props.sample}
          onPaint={(change) => {
            feel('tick')
            void props.onPaint(change).catch(fail)
          }}
        />
      </div>
    </Pictures>
  )
}
