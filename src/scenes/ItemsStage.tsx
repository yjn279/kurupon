'use dom'

import { Suspense, use, type CSSProperties, type ReactNode } from 'react'
import { capsulePhoto } from '@/recipe/photos'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space, stageCss } from '@/ui/theme'
import { useLive, type Common } from './live'
import { Heart, ItemPicture, Picture, PICTURE, Pictures, wishing } from './Picture'
import { listCss, Swap, type SwapView } from './Swap'

type Entry = SceneItem & { count: number }
type Props = Common & {
  title?: string
  lead: string
  /** 交換に出す品。lead に絵を添える */
  from?: SceneItem
  /** lead の下に小さく添える決まり */
  rule?: string
  /** あけていないカプセル。機械ごとに1つにまとめる */
  capsules?: { id: string; color: string; label: string; sub: string }[]
  /** セットごとの品。count は、持っている数の印 */
  groups: { id: string; label: string; sub: string; items: Entry[] }[]
  /** 品を押すと「ほしい」を付け外しする。どの品にもハートを出す */
  wants?: boolean
  /** 手に入れたばかりの品。見える所まで動かし、1回跳ねる */
  arrived?: string
  /** 選んだ物を確かめる画面を重ねる */
  swap?: SwapView
  onSwap?: () => Promise<void>
  onBack?: () => Promise<void>
  onOpen?: (capsuleId: string) => Promise<void>
  onPick: (itemId: string) => Promise<void>
}

/** 並べるときの絵の1辺。1列に4つ並ぶ。1セットだけのときは、3つずつ大きく並べる */
const SMALL = '27vw'
const LARGE = `min(${PICTURE}px, 36vw)`

const css =
  stageCss +
  listCss +
  `
.group { width:100%; padding:${space.large}px 0 0 }
.group h2 { display:flex; flex-wrap:wrap; align-items:baseline; gap:0 ${space.medium}px; margin:0; padding:0 ${space.side}px; font-size:inherit; font-weight:800 }
.group h2 small { color:${color.quiet}; font-size:.88em }
.from { display:flex; align-items:center; gap:${space.medium}px }
.from .photo { width:72px; margin:0 }
.from div { flex:1 1 0; min-width:0; word-break:keep-all }
.from small { display:block; color:${color.quiet}; font-size:.88em }
.capsules { display:flex; flex-wrap:wrap; justify-content:center }
.play .capsule { min-width:46%; padding:0; color:${color.ink}; font-size:inherit; line-height:1.3 }
.capsule .photo { width:30vw; margin-bottom:-${space.small}px }
.capsule strong { display:block; color:${color.press} }
.family { padding:${space.small}px 0 }
.row { display:flex; justify-content:center; height:calc(var(--picture) * .87) }
.play .toy { position:relative; width:calc(var(--picture) * .89); padding:0; z-index:1 }
.play .toy.away { z-index:0 }
.toy .photo { position:absolute; bottom:calc(var(--picture) * -.065); left:50%; width:var(--picture); margin-left:calc(var(--picture) / -2); pointer-events:none; transition:transform ${motion.appear}ms }
.toy:active .photo { transform:translateY(-8px) }
/* 隣の品の印に見えないように、品の近くに置く */
.toy svg.heart { top:14%; left:12% }
.away img { filter:brightness(0) invert(.89) ${['2px 0', '-2px 0', '0 2px', '0 -2px'].map((at) => `drop-shadow(${at} ${color.ground})`).join(' ')} }
.arrived img { animation:appear ${motion.appear}ms, hop ${motion.touch}ms ${motion.appear}ms }
@keyframes hop { 40% { transform:translateY(-18%) } 75% { transform:scale(1.06, .92) } }
.toy b { position:absolute; right:-4px; bottom:calc(var(--picture) * .6); padding:0 7px; border-radius:99px; background:${color.ink}; color:${color.ground}; font-size:.88em; line-height:1.6 }
.toy:not(:has(img)) b { visibility:hidden }
`

export default function ItemsStage(props: Props) {
  const { fontScale, title, lead, from, rule, capsules = [], groups, wants, arrived, swap } = props
  const { feel, touched, fail } = useLive(props)
  const photos = capsules.map(({ color }) => capsulePhoto(color, Math.round(PICTURE * devicePixelRatio)))
  const roomy = groups.length === 1 && groups[0].items.length < 10
  function pick(id: string, take: (id: string) => Promise<void>) {
    feel('soft')
    void take(id).catch(fail)
  }
  return (
    <Pictures drawing={props.drawing} onError={props.onError}>
      <style>{css}</style>
      <div className={from ? 'stage' : 'stage tab'} style={{ height: props.height }} {...touched}>
        {/* 確かめる品の絵を、並んだ品より先に描く */}
        {swap && (
          <Swap
            key={swap.id}
            {...swap}
            fontScale={fontScale}
            reduceMotion={props.reduceMotion}
            feel={feel}
            onAction={() => void props.onSwap!().catch(fail)}
            onBack={() => void props.onBack!().catch(fail)}
          />
        )}
        <div className="play" style={{ height: '100%' }} inert={!!swap}>
          <section style={{ fontSize: size.machine * fontScale }}>
            <div className="top">
              {title && <h1 style={{ fontSize: size.title * fontScale }}>{title}</h1>}
              {from ? (
                <div className="from">
                  <ItemPicture item={from} />
                  <div>
                    {lead}
                    {rule && <small>{rule}</small>}
                  </div>
                </div>
              ) : (
                <p style={{ fontSize: size.note * fontScale }}>{lead}</p>
              )}
            </div>
            {capsules.length > 0 && (
              <div className="group">
                <h2>あけていないカプセル</h2>
                <div className="capsules">
                  {capsules.map(({ id, label, sub }, i) => (
                    <button
                      key={id}
                      className="capsule"
                      aria-label={`${label}のカプセルをあける ${sub}`}
                      onClick={() => pick(id, props.onOpen!)}
                    >
                      <Picture url={photos[i]} />
                      {label} {sub}
                      <strong>あける</strong>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Suspense fallback={null}>
              <AfterCapsules photos={photos}>
                {groups.map(({ id, label, sub, items }) => (
                  <div key={id} className="group">
                    <h2>
                      {label}
                      <small>{sub}</small>
                    </h2>
                    <div className="family" style={{ '--picture': roomy ? LARGE : SMALL } as CSSProperties}>
                      {rows(items, roomy || items.length > 7).map((row, i) => (
                        <div key={i} className="row">
                          {row.map((item) => (
                            <button
                              key={`${item.id} ${item.count}`}
                              ref={item.id === arrived ? show : undefined}
                              className={[
                                'toy',
                                item.silhouette && 'away',
                                item.id === arrived && 'arrived',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              aria-label={
                                wants
                                  ? `${item.label}、ほしい`
                                  : [item.label, item.sub, item.wanted && 'ほしい'].filter(Boolean).join(' ')
                              }
                              aria-pressed={wants ? !!item.wanted : undefined}
                              onClick={(e) => {
                                if (!wants) return pick(item.id, props.onPick)
                                wishing(!item.wanted, e.currentTarget, feel, props.reduceMotion)
                                void props.onPick(item.id).catch(fail)
                              }}
                            >
                              <ItemPicture item={item}>{wants ? <Heart on={!!item.wanted} /> : undefined}</ItemPicture>
                              {item.count > 0 && <b>×{item.count}</b>}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </AfterCapsules>
            </Suspense>
          </section>
        </div>
      </div>
    </Pictures>
  )
}

const show = (place: HTMLElement | null) => place?.scrollIntoView({ block: 'center' })

/** カプセルの絵がそろってから、棚の品を描き始める */
function AfterCapsules({ photos, children }: { photos: Promise<string>[]; children: ReactNode }) {
  for (const photo of photos) use(photo)
  return children
}

/** 集合写真のように、前後の列をずらして並べる */
function rows(items: Entry[], three: boolean) {
  if (items.length < 4) return [items]
  const side = Math.round(items.length / 3)
  const back = three ? side : Math.ceil(items.length / 2)
  const front = three ? items.length - side : items.length
  return [items.slice(0, back), items.slice(back, front), items.slice(front)].filter((row) => row.length)
}
