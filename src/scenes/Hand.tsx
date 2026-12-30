import { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { buildMouth, MOUTH_VIEW } from '@/recipe/machine'
import type { SceneItem } from '@/ui/scene'
import { color, motion, size, space } from '@/ui/theme'
import ItemStage from './ItemStage'
import { clamp, ease, mount, split, useLive, type Common } from './live'

export type HandView = {
  item: SceneItem | null
  secret: boolean
  /** カプセルから品が出た */
  onBorn: () => Promise<void>
  /** 言葉を渡したカプセル。無ければ、できている品を手に取っている */
  capsule?: {
    color: string
    words: string
    /** 渡したばかり。食べるところから見せる */
    fresh: boolean
    state: 'waiting' | 'making' | 'unsure' | 'made' | 'failed'
    /** 作り始めた時刻 */
    at?: number
    /** できなかった訳 */
    failure?: { title: string; note: string }
  }
}

export const handCss = `
/* 言葉から品の名前まで、カプセルが同じ所にとどまるように、下の言葉の場所を取っておく */
/* 下の言葉が画面に収まるように、狭い画面ではカプセルを小さくする */
.eater .play.held { grid-template-rows:1fr minmax(140px, min(100vw, 440px)) auto }
.eater .play .aside { min-height:5.4em }
/* カプセルの手前の側は、品より手前に重ねる */
.inHand .cover { z-index:1; visibility:hidden }
.letters { display:block; word-break:keep-all; overflow-wrap:anywhere }
.letters i { display:inline-block; font-style:normal; position:relative; z-index:2; will-change:transform }
.play .said { display:block; color:${color.quiet} }
.play .lead { white-space:pre-line }
.play .lead b { display:block; font-size:1.2em; margin-bottom:${space.small}px }
`

/** 口の開き。上のふたを、奥のふちを軸に持ち上げる角度 */
const OPEN = 27
const RADIAN = Math.PI / 180

/** 言葉を食べて、かんで、品を出すカプセル。出た品は、そのまま手に取れる */
export function Hand(props: Common & HandView) {
  const { capsule, item, reduceMotion, fontScale } = props
  const latest = useRef(props)
  latest.current = props
  const { animate, wait, stop, feel, fail } = useLive(props)
  const canvas = useRef<HTMLCanvasElement>(null)
  const cover = useRef<HTMLCanvasElement>(null)
  const letters = useRef<HTMLSpanElement>(null)
  const mouth = useRef<ReturnType<typeof openMouth> | null>(null)
  const busy = useRef(false)
  /** 口を開けて言葉を待つ、口を閉じている、言葉を口から戻した、品が出た */
  const [phase, setPhase] = useState<'words' | 'shut' | 'back' | 'toy'>(
    !capsule ? 'toy' : capsule.state === 'failed' ? 'back' : capsule.fresh ? 'words' : 'shut',
  )
  /** 開いてから、言葉を食べた */
  const eaten = useRef(false)
  const shown = useRef(phase)
  shown.current = phase

  useEffect(() => {
    if (!capsule) return
    try {
      mouth.current = openMouth(canvas.current!, capsule.color)
      mouth.current.pose({ jaw: phase === 'shut' ? 0 : 1 }, true)
    } catch (error) {
      fail(error)
    }
    return () => {
      mouth.current?.dispose()
      mouth.current = null
    }
  }, [])

  /** いまの様子に合わせて、次の動きを1つ始める */
  function next() {
    const { capsule, item } = latest.current
    if (!capsule || busy.current || shown.current === 'toy') return
    if (shown.current === 'back' && capsule.state === 'failed') return
    if (shown.current !== 'shut') {
      // 書く画面が消えるのを待って、食べはじめる
      busy.current = true
      wait(motion.still, swallow)
    } else if (capsule.state === 'failed') spit()
    else if (capsule.state === 'made' && item) hatch()
    else if (capsule.state === 'making') bite()
    else stop()
  }
  useEffect(next, [phase, capsule?.state, !!item])

  /** 1文字ずつ口へ飛ばす。back なら、口から元の場所へ戻す */
  function fly(back: boolean) {
    const box = canvas.current!.getBoundingClientRect()
    const all = [...letters.current!.children] as HTMLElement[]
    all.forEach((letter, i) => {
      const { left, top, width, height } = letter.getBoundingClientRect()
      const x = box.left + box.width * 0.5 - left - width / 2
      const y = box.top + box.height * 0.5 - top - height / 2
      const spin = ((i * 47) % 80) - 40
      const path = [
        { transform: 'none', opacity: 1 },
        {
          transform: `translate(${x * 0.35}px,${y * 0.3 - 16}px) rotate(${spin / 2}deg) scale(1.1)`,
          opacity: 1,
          offset: 0.45,
        },
        {
          transform: `translate(${x}px,${y}px) rotate(${spin}deg) scale(.4)`,
          opacity: 1,
          offset: 0.92,
        },
        {
          transform: `translate(${x}px,${y + 8}px) rotate(${spin}deg) scale(.3)`,
          opacity: 0,
        },
      ]
      letter.animate(path, {
        duration: motion.letter,
        delay: motion.letters * (i / all.length),
        easing: 'ease-in',
        fill: 'both',
        direction: back ? 'reverse' : 'normal',
      })
    })
  }
  function swallow() {
    eaten.current = true
    const count = Math.min(6, [...latest.current.capsule!.words].length)
    let gulped = 0
    if (!reduceMotion) fly(false)
    animate(
      motion.letters + motion.letter,
      (t) => {
        // 文字が口に入るたびに、手に伝える
        const passed = Math.floor(
          clamp((t * (motion.letters + motion.letter) - motion.letter) / motion.letters) * count,
        )
        if (passed > gulped) feel('tick')
        gulped = passed
      },
      () => {
        setPhase('shut')
        animate(
          motion.jaw,
          (t) => mouth.current!.pose({ jaw: 1 - t * t }),
          () => {
            feel('thud')
            settle()
          },
        )
      },
    )
  }
  /** 口を閉じた反動で、少しはずむ */
  function settle() {
    animate(
      motion.jaw * 2,
      (t) =>
        mouth.current!.pose(
          {
            jaw: 0,
            hop: Math.sin(Math.PI * t) * (1 - t),
            lean: Math.sin(2 * Math.PI * t) * 0.3,
          },
          t === 1,
        ),
      () => {
        busy.current = false
        next()
      },
    )
  }
  /** 2回かんで、休む。休む間は描かない */
  function bite() {
    if (reduceMotion) return
    busy.current = true
    const side = Math.random() < 0.5 ? -1 : 1
    animate(
      motion.bite,
      (t) => {
        const chew = Math.sin(2 * Math.PI * t) ** 2
        mouth.current!.pose(
          {
            jaw: 0.2 * chew,
            hop: 0.16 * chew,
            lean: side * 0.45 * Math.sin(2 * Math.PI * t),
          },
          t === 1,
        )
      },
      () => {
        busy.current = false
        if (latest.current.capsule!.state === 'making') wait(motion.rest, next)
        else next()
      },
    )
  }
  /** 外からたたくと、中身がごとっと動く */
  function knock() {
    if (busy.current || phase !== 'shut' || capsule?.state === 'made') return
    busy.current = true
    feel('tick')
    animate(
      motion.bite,
      (t) => mouth.current!.pose({ jaw: 0, lean: Math.sin(5 * Math.PI * t) * (1 - t) }, t === 1),
      () => {
        feel('soft')
        busy.current = false
        next()
      },
    )
  }
  /** 言葉を口から戻す */
  function spit() {
    busy.current = true
    animate(
      motion.jaw,
      (t) => mouth.current!.pose({ jaw: ease(t), hop: 0.4 * Math.sin(Math.PI * t) }, t === 1),
      () => {
        feel('soft')
        busy.current = false
        setPhase('back')
      },
    )
  }
  useEffect(() => {
    if (phase === 'back' && eaten.current && !reduceMotion) fly(true)
  }, [phase])

  /** 身ぶるいして、一拍おいて、割れる */
  function hatch() {
    busy.current = true
    let shakes = 0
    animate(
      motion.shiver,
      (t) => {
        const now = Math.floor(t * 6)
        if (now > shakes) feel('soft')
        shakes = now
        mouth.current!.pose({ jaw: 0.06 * t, lean: 0.8 * t * Math.sin(6 * Math.PI * t) }, t === 1)
      },
      () => {
        // 動きを減らす設定では、割れる途中を見せない
        if (!reduceMotion) mouth.current!.wrap(cover.current)
        mouth.current!.pose({ jaw: 0 }, true)
        wait(motion.still, () => setPhase('toy'))
      },
    )
  }
  useEffect(() => {
    if (phase !== 'toy' || !capsule) return
    void props.onBorn().catch(fail)
    // 品は ItemStage が先に組み立て、割れるすき間の奥でふくらみ始めている
    if (!reduceMotion) cover.current!.style.visibility = 'visible'
    animate(
      motion.split,
      (t) => split(mouth.current!, canvas.current!, cover.current!, t),
      () => (canvas.current!.style.visibility = 'hidden'),
    )
  }, [phase])

  const said = capsule && [...capsule.words]
  return (
    <div
      className={capsule && 'eater'}
    >
      <ItemStage
        {...props}
        dom={undefined}
        capsuleColor={null}
        making={!!capsule}
        item={phase === 'toy' ? item : null}
        onTwisted={async () => {}}
        title={
          capsule &&
          (phase !== 'shut' && phase !== 'toy' ? (
            <span
              ref={letters}
              className="letters"
              aria-label={capsule.words}
              style={{
                fontSize: (said!.length > 24 ? size.body : said!.length > 9 ? size.title : size.reveal) * fontScale,
              }}
            >
              {said!.map((letter, i) => (
                <i key={i} aria-hidden="true" style={{ whiteSpace: 'pre' }}>
                  {letter}
                </i>
              ))}
            </span>
          ) : (
            <Mood {...capsule} />
          ))
        }
        lead={capsule && <Lead {...capsule} phase={phase} />}
      >
        {capsule && (
          <>
            <canvas ref={canvas} />
            <canvas ref={cover} className="cover" />
            {phase === 'shut' && <div className="grasp" onPointerDown={knock} />}
          </>
        )}
      </ItemStage>
    </div>
  )
}

/** 待っている間の見出し。中のことは分からないので、待った長さだけで変える */
const moods: [after: number, words: string][] = [
  [28_000, 'よく、かむ子です'],
  [12_000, 'まだ、もぐもぐ中'],
  [0, 'かみくだいています'],
]

/** 作り始めてからの長さ */
function useWaited(at?: number) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return at ? Math.max(0, now - at) : 0
}

function Mood({ state, at }: NonNullable<HandView['capsule']>) {
  const waited = useWaited(at)
  const words =
    state === 'waiting'
      ? '順番を、待っています'
      : state === 'unsure'
        ? '電波が、途中で切れました'
        : state === 'made'
          ? 'ごくり。'
          : moods.find(([after]) => waited >= after)![1]
  return <span style={{ fontSize: '.75em', wordBreak: 'keep-all' }}>{words}</span>
}

function Lead({ state, at, words, failure, phase }: NonNullable<HandView['capsule']> & { phase: string }) {
  const waited = useWaited(at)
  if (state === 'failed')
    return (
      phase === 'back' && (
        <span className="lead">
          <b>{failure!.title}</b>
          {failure!.note}
        </span>
      )
    )
  return (
    <span className="lead" style={{ visibility: phase === 'shut' || phase === 'toy' ? 'visible' : 'hidden' }}>
      <span className="said">「{words}」</span>
      {state === 'made'
        ? ''
        : state === 'waiting'
          ? 'いまの品ができたら、食べはじめます'
          : state === 'unsure'
            ? 'つながったら、続けます。\nつくりなおさなくて平気です'
            : (waited < 60_000 ? 'ふつうは、1分以内です。' : 'いつもより、かかっています。') +
              '\nほかの品を見ていても平気です'}
    </span>
  )
}

/** 口のように開く、大きなカプセル */
function openMouth(target: HTMLCanvasElement, paint: string) {
  const mounted = mount(target, buildMouth(paint), MOUTH_VIEW)
  const { model, draw } = mounted
  const { lid } = model.live
  const home = lid[0].quaternion.clone()
  const place: T.Vector3 = lid[0].userData.home
  const hinge = place.clone().add(new T.Vector3(0, 0, -49))
  const axis = new T.Vector3(1, -0.1, 0).normalize()
  const turn = new T.Quaternion()
  return {
    ...mounted,
    /** jaw は口の開き、hop は浮き上がり、lean は左右の傾き。どれも 0〜1 が目安 */
    pose({ jaw, hop = 0, lean = 0 }: { jaw: number; hop?: number; lean?: number }, still = false) {
      turn.setFromAxisAngle(axis, -jaw * OPEN * RADIAN)
      lid[0].position.copy(place).sub(hinge).applyQuaternion(turn).add(hinge)
      lid[0].quaternion.copy(home).premultiply(turn)
      model.object.position.y = 12 * hop
      model.object.rotation.z = 0.1 * lean
      draw(!still)
    },
  }
}
