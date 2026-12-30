'use dom'

import { useEffect, useRef, type CSSProperties } from 'react'
import { buildCapsule, CAPSULE_VIEW } from '@/recipe/machine'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space, stageCss } from '@/ui/theme'
import { mount, useLive, type Common } from './live'
import { ItemPicture, PICTURE, Watch } from './Picture'
import { listCss, Swap, type SwapView } from './Swap'

type Entry = SceneItem & { count: number }
type Props = Common & {
  title?: string
  lead: string
  /** 交換に出す品。lead に絵を添える */
  from?: SceneItem
  /** あけてないカプセル。機械ごとに1つにまとめる */
  capsules?: { id: string; color: string; label: string; sub: string }[]
  /** セットごとの品。count は、持っている数の印 */
  groups: { id: string; label: string; sub: string; items: Entry[] }[]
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
const SMALL = '30vw'
const LARGE = `min(${PICTURE}px, 39vw)`

const css =
  stageCss +
  listCss +
  `
.group { width:100%; padding:${space.large}px 0 0 }
.group h2 { display:flex; flex-wrap:wrap; align-items:baseline; gap:0 ${space.medium}px; margin:0; padding:0 ${space.side}px; font-size:inherit; font-weight:800 }
.group h2 small { color:${color.quiet}; font-size:.88em }
.from { display:flex; align-items:center; gap:${space.medium}px }
.from img { width:72px }
.capsules { display:flex; flex-wrap:wrap; justify-content:center }
.play .capsule { min-width:46%; padding:0; color:${color.ink}; font-size:inherit; line-height:1.3 }
.capsule span { display:block; position:relative; width:${SMALL}; aspect-ratio:1; margin:0 auto -${space.small}px }
.family { padding:calc(var(--picture) * .26) 0 ${space.small}px }
.row { display:flex; justify-content:center; height:calc(var(--picture) * .68) }
.play .toy { position:relative; width:calc(var(--picture) * .8); padding:0; z-index:1 }
.play .toy.away { z-index:0 }
.toy img { position:absolute; bottom:calc(var(--picture) * -.08); left:50%; width:var(--picture); margin-left:calc(var(--picture) / -2); pointer-events:none; transition:transform ${motion.appear}ms; animation:appear ${motion.appear}ms }
.toy:active img { transform:translateY(-8px) }
.away img { filter:brightness(0) invert(.89) ${['2px 0', '-2px 0', '0 2px', '0 -2px'].map((at) => `drop-shadow(${at} ${color.ground})`).join(' ')} }
.had img { opacity:.4 }
.arrived img { animation:appear ${motion.appear}ms, hop ${motion.touch}ms ${motion.appear}ms }
@keyframes hop { 40% { transform:translateY(-18%) } 75% { transform:scale(1.06, .92) } }
.toy b { position:absolute; right:-4px; bottom:calc(var(--picture) * .6); padding:0 7px; border-radius:99px; background:${color.ink}; color:${color.ground}; font-size:.88em; line-height:1.6 }
.toy:not(:has(img)) b { visibility:hidden }
`

export default function ItemsStage(props: Props) {
  const { fontScale, title, lead, from, capsules = [], groups, arrived, swap } = props
  const { feel, unlock, fail } = useLive(props)
  const roomy = groups.length === 1 && groups[0].items.length < 10
  function pick(id: string, take: (id: string) => Promise<void>) {
    feel('soft')
    void take(id).catch(fail)
  }
  return (
    <Watch onError={props.onError}>
      <style>{css}</style>
      <div className="stage" style={{ height: props.height }} onPointerDownCapture={unlock}>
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
                  {lead}
                </div>
              ) : (
                <p style={{ fontSize: size.note * fontScale }}>{lead}</p>
              )}
            </div>
            {capsules.length > 0 && (
              <div className="group">
                <h2>あけてないカプセル</h2>
                <div className="capsules">
                  {capsules.map(({ id, color, label, sub }) => (
                    <button
                      key={id}
                      className="capsule"
                      aria-label={`${label}のカプセルをあける ${sub}`}
                      onClick={() => pick(id, props.onOpen!)}
                    >
                      <Shell color={color} fail={fail} />
                      {label} {sub}
                    </button>
                  ))}
                </div>
              </div>
            )}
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
                            // 選ぶときは、もう持っている品を控えめにする
                            from && item.count && 'had',
                            item.id === arrived && 'arrived',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          aria-label={[item.label, item.sub].join(' ')}
                          onClick={() => pick(item.id, props.onPick)}
                        >
                          <ItemPicture item={item} />
                          {item.count > 0 && <b>×{item.count}</b>}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      </div>
    </Watch>
  )
}

const show = (place: HTMLElement | null) => place?.scrollIntoView({ block: 'center' })

/** 集合写真のように、前後の列をずらして並べる */
function rows(items: Entry[], three: boolean) {
  const side = Math.round(items.length / 3)
  const back = three ? side : Math.ceil(items.length / 2)
  const front = three ? items.length - side : items.length
  return [items.slice(0, back), items.slice(back, front), items.slice(front)].filter((row) => row.length)
}

function Shell({ color, fail }: { color: string; fail: (error: unknown) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    try {
      const shell = mount(canvas.current!, buildCapsule(color), CAPSULE_VIEW)
      shell.draw()
      shell.dispose()
    } catch (error) {
      fail(error)
    }
  }, [color])
  return (
    <span>
      <canvas ref={canvas} />
    </span>
  )
}
