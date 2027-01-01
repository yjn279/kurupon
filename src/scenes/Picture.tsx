import { Component, Suspense, use, useEffect, useRef, type ReactNode } from 'react'
import type { Look, Recipe } from '@/lib'
import { capsulePhoto, machinePhoto, openAlbum, toyPhoto, want } from '@/recipe/photos'
import type { SceneItem } from '@/ui/scene'

/** 並べる絵の1辺。どの画面も同じ大きさで描き、同じ絵を使い回す */
export const PICTURE = 160
/** 機械の絵の1辺。まわりに影の余白を含む */
export const MACHINE = 172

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
export function Picture({ url }: { url: Promise<string> }) {
  return (
    <span className="photo">
      <Suspense fallback={<Waiting url={url} />}>
        <Drawn url={url} />
      </Suspense>
    </span>
  )
}

export const itemPhoto = ({ recipe, silhouette }: SceneItem) =>
  toyPhoto(recipe, silhouette, Math.round(PICTURE * devicePixelRatio))

export function ItemPicture({ item }: { item: SceneItem }) {
  return <Picture url={itemPhoto(item)} />
}

/** 閉じたカプセル */
export function CapsulePicture({ color }: { color: string }) {
  return <Picture url={capsulePhoto(color, Math.round(PICTURE * devicePixelRatio))} />
}

/** 見本を窓に載せた機械 */
export function MachinePicture({ look, sample, size = MACHINE }: { look: Look; sample: Recipe; size?: number }) {
  return <Picture url={machinePhoto(look, sample, Math.round(size * devicePixelRatio))} />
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
