import { Component, Suspense, use, useEffect, useRef, type ReactNode } from 'react'
import type { Look, Recipe } from '@/lib'
import { capsulePhoto, machinePhoto, openAlbum, toyPhoto, want } from '@/recipe/photos'
import type { SceneItem } from '@/ui/scene'
import { motion } from '@/ui/theme'
import type { useLive } from './live'

/** 並べる絵の1辺。どの画面も同じ大きさで描き、同じ絵を使い回す */
export const PICTURE = 160
/** 機械の絵の1辺。まわりに影の余白を含む */
export const MACHINE = 172
/** 一覧で大きく見せる機械の絵の1辺 */
export const LISTED = 360

/** 絵ができるまでの目印。画面に入っている間は、先に描いてもらう */
function Waiting({ url }: { url: Promise<string> }) {
  const place = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const watch = new IntersectionObserver(([{ isIntersecting }]) => want(url, isIntersecting))
    watch.observe(place.current!)
    return () => {
      watch.disconnect()
      want(url, false)
    }
  }, [url])
  return <span ref={place} />
}

function Drawn({ url }: { url: Promise<string> }) {
  return <img alt="" src={use(url)} />
}

/** 並べて見せる静止画。できるまでは、置き場所に床の影だけを出す */
export function Picture({ url, children }: { url: Promise<string>; children?: ReactNode }) {
  return (
    <span className="photo">
      <Suspense fallback={<Waiting url={url} />}>
        <Drawn url={url} />
      </Suspense>
      {children}
    </span>
  )
}

export const itemPhoto = ({ recipe, silhouette }: SceneItem) =>
  toyPhoto(recipe, silhouette, Math.round(PICTURE * devicePixelRatio))

/** 「ほしい」のハート。on でない形は、品を押すと付けられることを示す */
export function Heart({ on }: { on: boolean }) {
  return (
    <svg className={on ? 'heart on' : 'heart'} viewBox="0 0 24 24" {...(on ? { role: 'img', 'aria-label': 'ほしい' } : { 'aria-hidden': true })}>
      <path d="M12 20.5C5.5 16 2.8 12.4 2.8 8.8a4.8 4.8 0 0 1 9.2-2 4.8 4.8 0 0 1 9.2 2c0 3.6-2.7 7.2-9.2 11.7Z" />
    </svg>
  )
}

/** 品を押して「ほしい」を付け外しする時の手応え。付ける時は、絵が弾んで音が鳴る */
export function wishing(
  wanted: boolean,
  place: HTMLElement,
  feel: ReturnType<typeof useLive>['feel'],
  reduceMotion: boolean,
) {
  feel(wanted ? 'pop' : 'soft')
  if (wanted && !reduceMotion)
    place
      .querySelector('.photo')!
      .animate([{}, { transform: 'translateY(-12%) scale(1.12)' }, {}], motion.touch / 2)
}

/** 品の絵。children が無ければ、ほしい品にハートを重ねる */
export function ItemPicture({ item, children = item.wanted && <Heart on /> }: { item: SceneItem; children?: ReactNode }) {
  return <Picture url={itemPhoto(item)}>{children}</Picture>
}

/** 閉じたカプセル */
export function CapsulePicture({ color }: { color: string }) {
  return <Picture url={capsulePhoto(color, Math.round(PICTURE * devicePixelRatio))} />
}

/** 見本を窓に載せた機械 */
export function MachinePicture({
  look,
  sample,
  size = MACHINE,
  density = devicePixelRatio,
}: {
  look: Look
  sample: Recipe
  size?: number
  /** 1ptあたりの画素の数 */
  density?: number
}) {
  return <Picture url={machinePhoto(look, sample, Math.round(size * density))} />
}

type Props = { drawing: string; onError: (message: string) => Promise<void>; children: ReactNode }

/** 絵を並べる所を包む。端末に残した絵を使えるようにし、描けなかったことは画面の側へ知らせる */
export class Pictures extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  constructor(props: Props) {
    super(props)
    openAlbum(props.drawing)
  }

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
