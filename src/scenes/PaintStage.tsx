'use dom'

import type { Recipe } from '@/lib'
import { stageCss } from '@/ui/theme'
import { useLive, type Common } from './live'
import { Paint, paintCss } from './Paint'
import { Pictures } from './Picture'

type Props = Common & {
  paint: string
  sample: Recipe
  onPaint: (color: string) => Promise<void>
}

/** 作り始める機械の色を選ぶ */
export default function PaintStage(props: Props) {
  const { feel, fail, touched } = useLive(props)
  return (
    <Pictures drawing={props.drawing} onError={props.onError}>
      <style>{stageCss + paintCss}</style>
      <div className="play" style={{ height: props.height }} {...touched}>
        <Paint
          paint={props.paint}
          sample={props.sample}
          onPaint={(color) => {
            feel('tick')
            void props.onPaint(color).catch(fail)
          }}
        />
      </div>
    </Pictures>
  )
}
