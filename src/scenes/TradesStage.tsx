'use dom'

import type { SceneItem } from '@/ui/scene'
import { color, size, space, stageCss } from '@/ui/theme'
import { useLive, type Common } from './live'
import { Pictures } from './Picture'
import { Arrows, listCss, Side, Swap, type SwapView } from './Swap'

/** from は、募集を出した人の呼び名 */
type Pair = { id: string; give: SceneItem; get: SceneItem; count: number; from?: string }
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
  onFriends: () => Promise<void>
}

const css =
  stageCss +
  listCss +
  `
.play .head { display:flex; align-items:center; justify-content:space-between; gap:${space.small}px }
.play .head h1 { flex:1 1 0; min-width:0 }
.play .head button { flex-shrink:0; white-space:nowrap }
.play .from { margin:0; padding:${space.small}px 0 0; color:${color.quiet}; font-size:.88em; text-align:center }
.trades li:has(.from) { padding-top:${space.small}px }
.trades { width:100%; margin:0; padding:0; list-style:none }
.trades li { border-bottom:1px solid ${color.line} }
.trades li:has(div.pair) { padding:${space.medium}px 0 }
.trades li:last-child { border:0 }
.play .trades button.pair { color:${color.ink}; font-size:inherit; padding:${space.medium}px ${space.small}px }
.trades button.pair:active .arrows { transform:scale(.92) }
.play .heads { padding-top:${space.large}px; color:${color.quiet} }
.play .why { width:100%; margin:0; padding:${space.large}px ${space.side}px 0; font-size:inherit; font-weight:800; text-align:left }
.play .nobody { width:40%; height:auto; margin:auto }
.list .scroll { padding-bottom:${space.medium}px; -webkit-mask-image:linear-gradient(black calc(100% - ${space.large}px), transparent) }
.list .foot { padding-bottom:${space.small}px }
.list .foot:not(:has(.main)) { border-top:1px solid ${color.line} }
.arrows + small { display:block; color:${color.ink}; font-size:.88em; white-space:nowrap }
`

export default function TradesStage(props: Props) {
  const { fontScale, title, lead, ready, mine, others, swap } = props
  const { feel, touched, fail } = useLive(props)
  const none = ready.length + mine.length + others.length === 0
  const run = (work: Promise<void>) => void work.catch(fail)
  const inside = ({ give, get, count }: Pair, live: boolean) => (
    <>
      <Side item={give} />
      <span>
        <Arrows live={live} />
        {count > 1 && <small>{count}件</small>}
      </span>
      <Side item={get} />
    </>
  )
  const who = ({ id, from }: Pair) =>
    from && (
      <p className="from" id={`from-${id}`}>
        {from}
      </p>
    )
  return (
    <Pictures drawing={props.drawing} onError={props.onError}>
      <style>{css}</style>
      <div className="stage tab" style={{ height: props.height }} {...touched}>
        {swap && (
          <Swap
            key={swap.id}
            {...swap}
            fontScale={fontScale}
            reduceMotion={props.reduceMotion}
            feel={feel}
            onAction={() => run(props.onSwap())}
            onBack={() => run(props.onBack())}
          />
        )}
        <div className="play column list" style={{ height: '100%', fontSize: size.machine * fontScale }} inert={!!swap}>
          <section className="scroll">
            <div className="top">
              <div className="head">
                <h1 style={{ fontSize: size.title * fontScale }}>{title}</h1>
                <button style={{ fontSize: size.body * fontScale }} onClick={() => run(props.onFriends())}>
                  友だち
                </button>
              </div>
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
                  {who(pair)}
                  <button
                    className="pair"
                    aria-describedby={pair.from && `from-${pair.id}`}
                    aria-label={`${pair.give.label}を出して、${pair.get.label}をもらう${pair.get.wanted ? '（ほしい物）' : ''}${pair.count > 1 ? ` ${pair.count}件` : ''}`}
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
                  {who(pair)}
                  <div className="pair">{inside(pair, false)}</div>
                </li>
              ))}
            </ul>
          </section>
          <div className="foot">
            <button
              className={none ? 'main' : undefined}
              style={{ fontSize: size.body * fontScale }}
              onClick={() => run(props.onShelf())}
            >
              たなの品を出す
            </button>
          </div>
        </div>
      </div>
    </Pictures>
  )
}
