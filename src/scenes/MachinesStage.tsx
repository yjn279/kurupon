'use dom'

import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Cursor, Look, MachinePage, Recipe } from '@/lib'
import { color, motion, photoCss, size, space } from '@/ui/theme'
import { useLive, type Common } from './live'
import { LISTED, MachinePicture, Pictures } from './Picture'

const css = `
${photoCss}
/* 送る並び。いちばん外に幅が無いと、iPhone では中の文字の幅まで縮む */
.list { width: 100%; overflow-y: auto; overscroll-behavior: contain; -webkit-user-select: none; user-select: none; -webkit-text-size-adjust: 100% }
.machines { display: flex; flex-direction: column; row-gap: ${space.large}px; width: 100%; margin: 0; padding: 0; list-style: none; font-family: system-ui, sans-serif; font-weight: 700; line-height: 1.45 }
.machines button { width: 100%; padding: 0 ${space.small}px; border: 0; background: none; color: ${color.ink}; font: inherit; text-wrap: balance; -webkit-tap-highlight-color: transparent }
.machines button:active .photo { transform: scale(.96) }
/* 低い画面でも、次の機械の頭が見える大きさにする */
.machines .photo { width: min(${LISTED}px, 100%, 52vh); margin-bottom: ${-space.medium}px; transition: transform ${motion.appear}ms }
.machines small { display: block; color: ${color.quiet}; font-size: .88em }
.machines .call { color: ${color.press} }
/* 空の台。まわりの余白は、機械の絵に合わせる */
.vacant { position: absolute; inset: 6% 20% 10%; display: flex; align-items: center; justify-content: center; border: 3px dashed ${color.shade}; border-radius: 12%; color: ${color.press}; font-size: 56px; font-weight: 400 }
`

/** 画面の前後1画面分。ここに入った行の絵を描き、端がここに来たら続きを頼む */
const NEARBY = '100% 0px'

/** sample は、機械の窓に載せる品。note は、名前の下に添える言葉。call は、それが次にできること */
type Entry = Look & { id: string; name: string; sample: Recipe; note?: string; call?: boolean }

type Props = Common & {
  machines: Entry[]
  onPick: (machineId: string) => Promise<void>
  /** 渡すと、並びの最後に空の台を置く */
  onAdd?: () => Promise<void>
  /** 並びの上と下に重なる物の高さ。その分を空けて、最初と最後の機械が隠れないようにする */
  over?: number
  under: number
  /** machines は最初のページで、続きは next を onMore に渡して読む */
  next?: Cursor | null
  /** 変わると、読んだ続きを捨てて、先頭に戻る */
  epoch?: string
  /** 増えると、先頭まで送る */
  topped?: number
  onMore?: (after: Cursor) => Promise<MachinePage | null>
}

type Listed = { epoch?: string; machines: Entry[]; next?: Cursor | null }

/**
 * 取り直した最初のページに、読んである続きをつなぐ。最初のページの終わりの機械が読んだ中にあれば、
 * その後ろを残し、送った位置を保つ。無ければ最初のページだけにする
 */
function merge(old: Listed, first: Listed): Listed {
  const last = first.machines.at(-1)?.id
  const at = old.machines.findIndex(({ id }) => id === last)
  const rest = old.machines.slice(at + 1)
  if (old.epoch !== first.epoch || !first.next || at < 0 || !rest.length) return first
  return { ...old, machines: [...first.machines, ...rest] }
}

/** 置いた行が、root の見える所から前後1画面分に出入りするたびに知らせる */
function useNearby(root: RefObject<HTMLDivElement | null>, change: (near: boolean) => void) {
  const place = useRef<HTMLLIElement>(null)
  useEffect(() => {
    const watch = new IntersectionObserver((entries) => change(entries.at(-1)!.isIntersecting), {
      root: root.current,
      rootMargin: NEARBY,
    })
    watch.observe(place.current!)
    return () => watch.disconnect()
  }, [])
  return place
}

type Pressing = (machine: Entry) => void

/** 画素は2倍までにして、描く時間と持つ量を抑える */
function Choice({ machine, drawn, pick }: { machine: Entry; drawn: boolean | undefined; pick: Pressing }) {
  return (
    <button type="button" onClick={() => pick(machine)}>
      {drawn ? (
        <MachinePicture
          look={machine}
          sample={machine.sample}
          size={LISTED}
          density={Math.min(devicePixelRatio, 2)}
        />
      ) : (
        // data-far は、遠いので描かない絵
        <span className="photo" data-far={drawn === false || undefined} />
      )}
      {machine.name}
      {machine.note && <small className={machine.call ? 'call' : undefined}>{machine.note}</small>}
    </button>
  )
}

/** 名前と高さは残し、近い時だけ絵を描く */
function Row({ root, machine, pick }: { root: RefObject<HTMLDivElement | null>; machine: Entry; pick: Pressing }) {
  const [near, setNear] = useState<boolean>()
  const place = useNearby(root, setNear)
  return (
    <li ref={place}>
      <Choice machine={machine} drawn={near} pick={pick} />
    </li>
  )
}

/** 並びの終わり。近づくと続きを頼む */
function End({ root, onNear }: { root: RefObject<HTMLDivElement | null>; onNear: () => void }) {
  const place = useNearby(root, (near) => near && onNear())
  return <li ref={place} aria-hidden style={{ height: 1 }} />
}

export default function MachinesStage(props: Props) {
  const { machines, fontScale, drawing, height, over, under, next, epoch, topped, onMore, onPick, onAdd, onError } = props
  const { feel, fail, touched } = useLive(props)
  const root = useRef<HTMLDivElement>(null)
  /** 続きを頼んでいる所 */
  const loading = useRef('')
  /** 続きを読めなかった。次に送ると、終わりの目印を置き直して頼み直す */
  const failed = useRef(false)
  const [tries, setTries] = useState(0)
  const [listed, setListed] = useState<Listed>({ epoch, machines, next })
  useEffect(() => {
    setListed((old) => merge(old, { epoch, machines, next }))
  }, [machines, next, epoch])
  useEffect(() => {
    root.current?.scrollTo(0, 0)
  }, [epoch])
  useEffect(() => {
    root.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [topped])

  async function more(after: Cursor) {
    const asked = `${listed.epoch} ${after.id}`
    if (loading.current === asked) return
    loading.current = asked
    try {
      const page = await onMore!(after)
      failed.current = !page
      // 待つ間に先頭から読み直した並びには、つながない
      if (page)
        setListed((old) =>
          `${old.epoch} ${old.next?.id}` === asked
            ? { ...old, machines: [...old.machines, ...page.machines], next: page.next }
            : old,
        )
    } finally {
      if (loading.current === asked) loading.current = ''
    }
  }
  const pick: Pressing = (machine) => {
    feel('soft')
    void onPick(machine.id).catch(fail)
  }
  const retry = () => {
    if (!failed.current) return
    failed.current = false
    setTries((n) => n + 1)
  }
  function add() {
    feel('soft')
    void onAdd!().catch(fail)
  }
  return (
    <Pictures drawing={drawing} onError={onError}>
      <style>{css}</style>
      {/* 下の移動の後ろは淡くする。暗い物が来ると、iOS 26 は下の移動のまわりを灰色にする */}
      <div
        ref={root}
        className="list"
        style={{ height, maskImage: `linear-gradient(#000 calc(100% - ${under}px), #0004 calc(100% - ${under / 2}px))` }}
        onScroll={retry}
        {...touched}
      >
        <ul className="machines" style={{ fontSize: size.body * fontScale, paddingTop: over, paddingBottom: under }}>
          {listed.machines.map((machine) => (
            <Row key={machine.id} root={root} machine={machine} pick={pick} />
          ))}
          {/* 絞り込みを替えた時と、読めなかった後に置き直し、近づいた知らせをもう一度受ける */}
          {listed.next && (
            <End
              key={`${listed.epoch} ${listed.next.id} ${tries}`}
              root={root}
              onNear={() => void more(listed.next!).catch(fail)}
            />
          )}
          {onAdd && (
            <li>
              <button type="button" onClick={add}>
                <span className="photo">
                  <span className="vacant" aria-hidden>
                    ＋
                  </span>
                </span>
                もう1台つくる
              </button>
            </li>
          )}
        </ul>
      </div>
    </Pictures>
  )
}
