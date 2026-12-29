// 並べて見せる静止画。描画の場所を1つだけ持ち、1枚ずつ描く。同じ絵は1度しか描かない
import type { Recipe } from '../../supabase/functions/_shared/recipe/format.ts'
import { buildMachine, MACHINE_VIEW } from './machine.ts'
import { buildToy, type Model } from './model.ts'
import { createStudio, TOY_VIEW, type Studio, type View } from './studio.ts'

let studio: Studio | undefined
export const getStudio = () => (studio ??= createStudio())
let last: Promise<unknown> = Promise.resolve()
const photos = new Map<string, Promise<string>>()

async function draw(build: () => Model, view: View, size: number, passes: number) {
  // 1枚ごとに画面の描き直しを待つ。名前と、触ったときの反応を先に見せる
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
  const model = build()
  const shot = getStudio().frame(model, size, view)
  const blob = await new Promise<Blob | null>((resolve) => shot.draw(passes).toBlob(resolve))
  shot.dispose()
  model.dispose()
  if (!blob) throw new Error('絵にできませんでした')
  return URL.createObjectURL(blob)
}

/** passes は1枚に重ねる回数。多いほど、縁と影のざらつきが消える */
function photo(key: string, build: () => Model, view: View, size: number, passes: number) {
  const known = photos.get(key)
  if (known) return known
  const next = last.then(() => draw(build, view, size, passes))
  photos.set(key, next)
  // 1枚が失敗しても、次の絵は描く。失敗は next を待つ側に届く
  last = next.catch(() => {})
  return next
}

/** 見本を載せた機械の絵の URL。size は1辺の画素の数 */
export const machinePhoto = (color: string, sample: Recipe, size: number) =>
  photo(JSON.stringify([color, sample, size]), () => buildMachine(color, sample), MACHINE_VIEW, size, 8)

/** 品の絵の URL */
export const toyPhoto = (recipe: Recipe, silhouette: boolean, size: number) =>
  photo(JSON.stringify([recipe, silhouette, size]), () => buildToy(recipe, { silhouette }), TOY_VIEW, size, 14)
