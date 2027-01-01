// 並べて見せる静止画。描画の場所を1つだけ持ち、見えている物から1枚ずつ描く。同じ絵は1度しか描かず、端末に残して次も使う
import type { Recipe } from '../../server/recipe/format.ts'
import type { Look } from '../lib/model.ts'
import { buildCapsule, buildMachine, CAPSULE_VIEW, MACHINE_VIEW } from './machine.ts'
import { buildToy, type Model } from './model.ts'
import { createStudio, drawable, Lost, TOY_VIEW, type Studio, type View } from './studio.ts'

let studio: Studio | undefined
export const getStudio = () => (studio ??= createStudio())
/** 描画が止まっている間の失敗なら真。撮影台を作れなかった失敗は、偽 */
export const stumbled = () => studio?.stumbled() ?? false
/** 描画が戻るのを待つ約束。戻らないと分かった後の絵は、待たずに同じ訳で失敗する */
let returning: Promise<void> | undefined
/** 描画を失った状態なら、戻ってから撮影台を作る */
async function openStudio() {
  try {
    return getStudio()
  } catch (error) {
    if (!(error instanceof Lost)) throw error
    await (returning ??= drawable())
    return getStudio()
  }
}
const photos = new Map<string, Promise<string>>()
/** 端末に残っているかを、まだ調べている絵 */
const reading = new Set<Promise<unknown>>()
/** 描くのを待っている絵 */
const waiting: { key: string; start: () => Promise<void> }[] = []
/** 画面に見えている、まだ無い絵 */
const wanted = new Set<string>()
let drawing = false

const done = <Result>(request: IDBRequest<Result>) =>
  new Promise<Result>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** 端末に残した絵の置き場。どの画面も同じ所を使う。開発中は残さない */
let album: Promise<string> | undefined

/** 置き場を決める。drawing は描く仕組みの指紋で、これが変わる前の絵は捨てる。絵を頼む前に呼ぶ */
export function openAlbum(drawing: string) {
  // 出どころを持たない Web の枠では、端末の置き場を使えない。iPhone の file: は使える
  if (__DEV__ || (window.origin === 'null' && location.protocol !== 'file:')) return
  album ??= (async () => {
    const name = 'photos ' + drawing
    for (const { name: old = '' } of await indexedDB.databases()) {
      if (old.startsWith('photos ') && old !== name) indexedDB.deleteDatabase(old)
    }
    return name
  })()
}

/** 端末に残した絵を読み書きする */
async function keep<Result>(use: (store: IDBObjectStore) => IDBRequest<Result>): Promise<Result | undefined> {
  if (!album) return
  const opening = indexedDB.open(await album)
  opening.onupgradeneeded = () => opening.result.createObjectStore('photos')
  const base = await done(opening)
  try {
    return await done(use(base.transaction('photos', 'readwrite').objectStore('photos')))
  } finally {
    base.close()
  }
}

async function draw(build: () => Model, view: View, size: number, passes: number): Promise<ArrayBuffer> {
  // 1枚ごとに画面の描き直しを待つ。名前と、触ったときの反応を先に見せる
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
  const studio = await openStudio()
  await studio.ready()
  const stops = studio.stops()
  let blob: Blob | null = null
  try {
    const model = build()
    const shot = studio.frame(model, size, view)
    blob = await new Promise<Blob | null>((resolve) => shot.draw(passes).toBlob(resolve))
    shot.dispose()
    model.dispose()
  } catch (error) {
    if (!studio.lost()) throw error
  }
  // 画素を読み出すまでに描画が止まった1枚は白いか、描けていないので、戻ってから描き直す
  if (studio.lost() || studio.stops() !== stops) return draw(build, view, size, passes)
  if (!blob) throw new Error('絵にできませんでした')
  return blob.arrayBuffer()
}

async function work() {
  drawing = true
  while (waiting.length) {
    // 残っている絵を全部出してから、無い絵を描く
    await Promise.allSettled(reading)
    const seen = waiting.findIndex(({ key }) => wanted.has(key))
    await waiting.splice(Math.max(0, seen), 1)[0].start()
  }
  drawing = false
}

/** 端末に残っていればそれを、無ければ順番が来たら描く */
async function find(key: string, paint: () => Promise<ArrayBuffer>) {
  const read = keep((store): IDBRequest<ArrayBuffer | undefined> => store.get(key))
  reading.add(read)
  const kept = await read.finally(() => reading.delete(read))
  if (kept) return kept
  const drawn = await new Promise<ArrayBuffer>((resolve, reject) => {
    waiting.push({ key, start: () => paint().then(resolve, reject) })
    if (!drawing) void work()
  })
  void keep((store) => store.put(drawn, key))
  return drawn
}

/** passes は1枚に重ねる回数。多いほど、縁と影のざらつきが消える */
function photo(key: string, build: () => Model, view: View, size: number, passes: number) {
  const known = photos.get(key)
  if (known) return known
  const url = find(key, () => draw(build, view, size, passes)).then((bytes) =>
    URL.createObjectURL(new Blob([bytes], { type: 'image/png' })),
  )
  photos.set(key, url)
  // 失敗は url を待つ側に届く。もう一度頼めば描き直す
  url.catch(() => photos.delete(key))
  return url
}

/** 待っている絵が画面に見えているかを伝える。見えている物から先に描く */
export function want(url: Promise<string>, visible: boolean) {
  for (const [key, photo] of photos) {
    if (photo !== url) continue
    if (visible) wanted.add(key)
    else wanted.delete(key)
  }
}

/** 見本を載せた機械の絵の URL。size は1辺の画素の数 */
export const machinePhoto = ({ color, capsuleColor, shape }: Look, sample: Recipe, size: number) =>
  photo(
    JSON.stringify([color, capsuleColor, shape, sample, size]),
    () => buildMachine({ color, capsuleColor, shape }, sample),
    MACHINE_VIEW,
    size,
    8,
  )

/** 閉じたカプセルの絵の URL */
export const capsulePhoto = (color: string, size: number) =>
  photo(JSON.stringify([color, size]), () => buildCapsule(color), CAPSULE_VIEW, size, 8)

/** 品の絵の URL */
export const toyPhoto = (recipe: Recipe, silhouette: boolean, size: number) =>
  photo(JSON.stringify([recipe, silhouette, size]), () => buildToy(recipe, { silhouette }), TOY_VIEW, size, 14)
