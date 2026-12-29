import { Component, Suspense, use, type ReactNode } from 'react'
import { toyPhoto } from '@/recipe/photos'
import type { SceneItem } from '@/ui/scene'

/** 品の絵の1辺。どの画面も同じ大きさで描き、同じ絵を使い回す */
export const PICTURE = 160

/** 描き終わるまで待つ静止画。Suspense で包む */
export function Picture({ url }: { url: Promise<string> }) {
  return <img alt="" src={use(url)} />
}

export function ItemPicture({ item }: { item: SceneItem }) {
  return (
    <Suspense>
      <Picture url={toyPhoto(item.recipe, item.silhouette, Math.round(PICTURE * devicePixelRatio))} />
    </Suspense>
  )
}

type Props = { onError: (message: string) => Promise<void>; children: ReactNode }

/** 描けなかったことを、画面の側へ知らせる */
export class Watch extends Component<Props, { failed: boolean }> {
  state = { failed: false }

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
