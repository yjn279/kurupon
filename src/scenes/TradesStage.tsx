'use dom'

import type { SceneItem } from '@/ui/scene'
import { color, size, space, stageCss } from '@/ui/theme'
import { useLive, type Common } from './live'
import { Pictures } from './Picture'
import { Arrows, listCss, Side, Swap, type SwapView } from './Swap'

/** from は、募集を出した人の呼び名 */
type Pair = { id: string; give: SceneItem; get: SceneItem; count: number; from?: string }
type Props = Common & {
  /** 下の移動に隠れる高さ。中身はその下まで流し、終わりは上まで送れるようにする */
  under: number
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
  onBack?: () => Promise<void>
}

const css =
  stageCss +
  listCss +
  `
/* 右上の「友だち」の丸の分を空ける */
.play .top h1 { padding-right:${44 + space.small}px }
.why small { display:block; color:${color.quiet}; font-size:.88em }
.play .from { margin:0; padding:${space.small}px 0 0; color:${color.quiet}; font-size:.88em; text-align:center }
.trades li:has(.from) { padding-top:${space.small}px }
.trades { width:100%; margin:0; padding:0; list-style:none }
.trades li { border-bottom:1px solid ${color.line} }
.trades li:has(div.pair) { padding:${space.medium}px 0 }
.trades li:last-child { border:0 }
.play .trades button.pair { color:${color.ink}; font-size:inherit; padding:${space.medium}px ${space.small}px }
.trades button.pair:active .arrows { transform:scale(.92) }
.play .heads { padding-top:${space.large}px; color:${color.quiet} }
.play .why { width:100%; margin:0; padding:${space.large}px ${space.side}px 0; font-size:inherit; font-weight:700; text-align:left }
/* 出す品がまだ無い、空の組 */
.slot { display:flex; flex-direction:column; align-items:center; gap:${space.small}px }
.slot i { display:flex; align-items:center; justify-content:center; width:88px; height:88px; border:2px dashed ${color.shade}; border-radius:50%; font-style:normal; font-size:34px; font-weight:400 }
.slot:first-child i { color:${color.press} }
.slot:last-child { color:${color.quiet} }
.arrows + small { display:block; color:${color.ink}; font-size:.88em; white-space:nowrap }
`

export default function TradesStage(props: Props) {
  const { fontScale, title, lead, ready, mine, others, swap, under } = props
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
  const who = ({ from }: Pair) => from && <p className="from">{from}</p>
  return (
    <Pictures drawing={props.drawing} onError={props.onError}>
      <style>{css}</style>
      <div className="stage tab" style={{ height: props.height }} {...touched}>
        {swap && (
          <Swap
            key={swap.id}
            {...swap}
            under={under}
            fontScale={fontScale}
            reduceMotion={props.reduceMotion}
            feel={feel}
            onAction={() => run(props.onSwap())}
            onBack={props.onBack && (() => run(props.onBack!()))}
          />
        )}
        <div className="play" style={{ height: '100%' }} inert={!!swap}>
          <section style={{ fontSize: size.machine * fontScale, paddingBottom: under }}>
            <div className="top">
              <h1 style={{ fontSize: size.title * fontScale }}>{title}</h1>
              <p style={{ fontSize: size.note * fontScale }}>{lead}</p>
            </div>
            {!none && (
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
            {mine.length > 0 && (
              <h2 className="why">
                お相手を待っています<small>押すと、取り消せます</small>
              </h2>
            )}
            <ul className="trades">
              {mine.map((pair) => (
                <li key={pair.id}>
                  <button
                    className="pair"
                    aria-label={`${pair.give.label}と${pair.get.label}の交換を取り消す`}
                    onClick={() => {
                      feel('soft')
                      run(props.onCancel(pair.id))
                    }}
                  >
                    {inside(pair, false)}
                  </button>
                </li>
              ))}
            </ul>
            {/* 自分の募集の並びの最後の、空の組 */}
            <ul className="trades">
              <li>
                <button
                  className="pair"
                  onClick={() => {
                    feel('soft')
                    run(props.onShelf())
                  }}
                >
                  <span className="slot">
                    <i>＋</i>
                    たなの品を出す
                  </span>
                  <Arrows />
                  <span className="slot">
                    <i>？</i>
                    ほしい品
                  </span>
                </button>
              </li>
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
        </div>
      </div>
    </Pictures>
  )
}
