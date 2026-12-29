'use dom'

import type { SceneItem } from '@/ui/scene'
import { color, size, space, stageCss } from '@/ui/theme'
import { useLive, type Common } from './live'
import { Watch } from './Picture'
import { Arrows, listCss, Side, Swap, type SwapView } from './Swap'

type Pair = { id: string; give: SceneItem; get: SceneItem }
type Props = Common & {
  title: string
  lead: string
  /** 応じられる物、自分が出している物、応じるための品が無い物 */
  ready: Pair[]
  mine: Pair[]
  others: Pair[]
  swap?: SwapView
  onPick: (tradeId: string) => Promise<void>
  onCancel: (tradeId: string) => Promise<void>
  onShelf: () => Promise<void>
  onSwap: () => Promise<void>
  onBack: () => Promise<void>
}

const css =
  stageCss +
  listCss +
  `
.trades { width:100%; margin:0; padding:0; list-style:none }
.trades li { border-bottom:1px solid ${color.line}; padding:${space.medium}px 0 }
.trades li:last-child { border:0 }
.play .trades button.pair { color:${color.ink}; font-size:inherit; padding:0 ${space.small}px }
.trades button.pair:active .arrows { transform:scale(.92) }
.play .heads { padding-top:${space.large}px; color:${color.quiet} }
.play .why { width:100%; margin:0; padding:${space.large}px ${space.side}px 0; font-size:inherit; font-weight:800; text-align:left }
.play .fromShelf { margin-bottom:${space.side}px }
.play .nobody { width:40%; height:auto; margin:auto }
`

export default function TradesStage(props: Props) {
  const { fontScale, title, lead, ready, mine, others, swap } = props
  const { feel, unlock, fail } = useLive(props)
  const none = ready.length + mine.length + others.length === 0
  const run = (work: Promise<void>) => void work.catch(fail)
  const inside = ({ give, get }: Pair, live: boolean) => (
    <>
      <Side item={give} />
      <Arrows live={live} />
      <Side item={get} />
    </>
  )
  return (
    <Watch onError={props.onError}>
      <style>{css}</style>
      <div className="stage" style={{ height: props.height }} onPointerDownCapture={unlock}>
        <div className="play" style={{ height: '100%' }} inert={!!swap}>
          <section style={{ fontSize: size.machine * fontScale }}>
            <div className="top">
              <h1 style={{ fontSize: size.title * fontScale }}>{title}</h1>
              <p style={{ fontSize: size.note * fontScale }}>{lead}</p>
            </div>
            {none ? (
              <Arrows className="nobody" />
            ) : (
              <div className="pair heads">
                <span>出す品</span>
                <span />
                <span>もらう品</span>
              </div>
            )}
            <ul className="trades">
              {ready.map((pair) => (
                <li key={pair.id}>
                  <button
                    className="pair"
                    aria-label={`${pair.give.label}を出して、${pair.get.label}をもらう`}
                    onClick={() => {
                      feel('soft')
                      run(props.onPick(pair.id))
                    }}
                  >
                    {inside(pair, true)}
                  </button>
                </li>
              ))}
            </ul>
            {mine.length > 0 && <h2 className="why">お相手を待っています</h2>}
            <ul className="trades">
              {mine.map((pair) => (
                <li key={pair.id}>
                  <div className="pair">{inside(pair, false)}</div>
                  <button
                    style={{ fontSize: size.machine * fontScale }}
                    aria-label={`${pair.give.label}と${pair.get.label}の交換を取り消す`}
                    onClick={() => run(props.onCancel(pair.id))}
                  >
                    取り消す
                  </button>
                </li>
              ))}
            </ul>
            {others.length > 0 && <h2 className="why">左の品があれば、とりかえられます</h2>}
            <ul className="trades">
              {others.map((pair) => (
                <li key={pair.id}>
                  <div className="pair">{inside(pair, false)}</div>
                </li>
              ))}
            </ul>
            <button
              className={none ? 'fromShelf main' : 'fromShelf'}
              style={{ fontSize: size.body * fontScale }}
              onClick={() => run(props.onShelf())}
            >
              たなの品を出す
            </button>
          </section>
        </div>
        {swap && (
          <Swap
            {...swap}
            fontScale={fontScale}
            reduceMotion={props.reduceMotion}
            feel={feel}
            onAction={() => run(props.onSwap())}
            onBack={() => run(props.onBack())}
          />
        )}
      </div>
    </Watch>
  )
}
