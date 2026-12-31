// カプセルトイの機械。色と屋根の形を選べる。窓から下はどの形も同じ
import * as T from 'three'
import type { Recipe } from '../../supabase/functions/_shared/recipe/format.ts'
import type { Look, Shape } from '../lib/model.ts'
import { MACHINE_COLORS } from './machineColors.ts'
import { assemble, Piece, shownBox, toPieces, type Model } from './model.ts'
import { RADIUS, START } from './pile.ts'
import { drum, extrude, plate, spin, tube, type Point2, type Point3 } from './shapes.ts'
import type { View } from './studio.ts'

const RADIAN = Math.PI / 180
const { snow, steel, ink, red, blue, purple } = MACHINE_COLORS
/** 取り出し口の奥 */
const pit = '#0b0e18'

type Paint = Piece['look']
const matte = (color: string): Paint => ({ color })
const gloss = (color: string): Paint => ({ color, finish: 'gloss' })
const metal = (color: string): Paint => ({ color, finish: 'metal' })
/** 窓を囲む外板。窓の中が明るい白になるよう、光をさえぎらず、色も映さない */
const lamp = (color: string): Paint => ({ color, finish: 'gloss', lamp: true })

function add<Item extends T.Object3D>(parent: T.Object3D, item: Item, at: Point3, turn: Point3 = [0, 0, 0]) {
  item.position.set(...at)
  item.rotation.set(turn[0] * RADIAN, turn[1] * RADIAN, turn[2] * RADIAN)
  parent.add(item)
  return item
}
/** 板。size は幅、高さ、奥行き、edge は正面の角と縁の丸み */
const panel = (parent: T.Object3D, paint: Paint, at: Point3, size: Point3, edge: Point2) =>
  add(parent, new Piece(plate(...size, ...edge), paint), at)
/** 正面を向いた円盤 */
const disk = (parent: T.Object3D, paint: Paint, at: Point3, radius: number, height: number, bevel: number) =>
  add(parent, new Piece(drum(radius, radius, height, bevel), paint), at, [90, 0, 0])

/** 真顔のしるし */
function face(parent: T.Object3D, back: Paint, line: Paint, at: Point3, radius: number) {
  const group = add(parent, new T.Group(), at, [0, 0, 18])
  group.scale.setScalar(radius / 10)
  const plaque: Point2[] = [
    [0, -0.75],
    [10, -0.75],
    [10, 0.5],
    [9.75, 0.75],
    [0, 0.75],
  ]
  add(group, new Piece(spin(plaque, 96), back), [0, 0, 0], [90, 0, 0])
  panel(group, line, [0, 0, 0.76], [19.6, 1.5, 0.35], [0.7, 0.1])
  for (const side of [-1, 1]) panel(group, line, [side * 3, 4, 0.76], [1.85, 3.55, 0.4], [0.92, 0.1])
  panel(group, line, [0, -4, 0.76], [7, 1.6, 0.4], [0.7, 0.1])
}

export const COIN_VIEW: View = { yaw: -19, pitch: 11, lens: 9, zoom: 0.92, floor: false }
export const CAPSULE_VIEW: View = { yaw: 0, pitch: 12, lens: 12, zoom: 0.8 }
export const marker = (color: string) => ([blue, red, purple].some((c) => c === color.toLowerCase()) ? snow : ink)

export function buildCoin() {
  const root = new T.Group()
  disk(root, gloss(red), [0, 0, 0], 41, 9, 2)
  for (const s of [1, -1]) {
    const side = add(root, new T.Group(), [0, 0, s * 4.5], [0, s < 0 ? 180 : 0, 0])
    add(side, new Piece(new T.TorusGeometry(35, 1.65, 12, 90), gloss(snow)), [0, 0, 0])
    face(side, matte(snow), gloss(red), [0, 0, 0.4], 26)
  }
  return assemble(root)
}

/** 直径は約100。手に取る大きさでだけ上下を別々に動かす。mouth は中が空いていて、口のように開く */
function capsule(paint: Paint, kind: 'window' | 'outlet' | 'hand' | 'mouth' = 'window') {
  const hollow = kind === 'mouth'
  const large = kind === 'hand' || hollow
  const cuts = large ? 40 : 12
  const profile: Point2[] = [
    ...(hollow
      ? Array.from({ length: 25 }, (_, i): Point2 => {
          const angle = ((24 - i) / 24) * (Math.PI / 2)
          return [46.4 * Math.cos(angle), 46.4 * Math.sin(angle) + 1.4]
        })
      : ([[0, 0]] as Point2[])),
    [47.8, 0],
    [49.8, 0.2],
    [50.4, 1],
    [50.4, 3.6],
    [50, 4.2],
    [49.4, 4.4],
    [49.4, 5],
    [49.8, 5.6],
  ]
  for (let i = 0; i <= cuts; i++) {
    const angle = 0.105 + (i * (Math.PI / 2 - 0.105)) / cuts
    profile.push([50 * Math.cos(angle), 50 * Math.sin(angle) + 1])
  }
  const half = spin(profile, large ? 128 : 36)
  const group = new T.Group()
  const ridge =
    kind !== 'window' &&
    tube(
      1.25,
      [
        [0, 8, 49.2],
        [0, 13, 48.2],
        [0, 18, 46.6],
        [0, 23, 44.4],
      ],
      2,
    )
  for (const s of [-1, 1]) {
    const part = add(group, new T.Group(), [0, s * 0.5, 0], [0, ridge ? s * 11 : 0, s < 0 ? 180 : 0])
    if (large) part.userData.live = s > 0 ? 'lid' : 'base'
    add(part, new Piece(half, paint), [0, 0, 0])
    if (s < 0 && !hollow) add(part, new Piece(drum(48.6, 48.6, 2), paint), [0, -0.5, 0])
    if (!ridge) continue
    for (let i = 0; i < 36; i++) {
      if (i % 18 >= 4 && i % 18 <= 14) add(part, new Piece(ridge, paint), [0, 0, 0], [0, i * 10, 0])
    }
    const mark = new T.Shape([new T.Vector2(-4, 5), new T.Vector2(0, 0), new T.Vector2(4, 5)])
    const triangle = new T.ExtrudeGeometry(mark, { depth: 0.3, bevelSize: 0.3, bevelThickness: 0.2, bevelSegments: 2 })
    add(part, new Piece(triangle, matte(marker(paint.color))), [0, 7, 49.6], [-11, 0, 0])
  }
  return group
}

export function buildCapsule(color: string) {
  const root = new T.Group()
  add(root, capsule(gloss(color), 'hand'), [0, 0, 0]).rotation.z = -0.22
  return assemble(root)
}

export const MOUTH_VIEW: View = { yaw: 0, pitch: 16, lens: 12, zoom: 0.62 }

/** 言葉を食べるカプセル */
export function buildMouth(color: string) {
  const root = new T.Group()
  add(root, capsule(gloss(color), 'mouth'), [0, 0, 0]).rotation.z = -0.1
  return assemble(root)
}

/** 台の上の見本。平たい品は、手前へ少し傾けて上の面を見せる */
function sample(parent: T.Object3D, recipe: Recipe) {
  const toy = toPieces(recipe)
  const box = shownBox(toy)
  const size = box.getSize(new T.Vector3())
  const middle = box.getCenter(new T.Vector3())
  const lean = size.y < size.x * 0.65 ? 20 : 0
  toy.position.set(-middle.x, -box.min.y, -middle.z)
  add(parent, new T.Group().add(toy), [0, 90.7 + lean * 0.42, 27], [lean, -7, 0]).scale.setScalar(
    Math.min(52 / size.y, 54 / size.x, 58 / size.z),
  )
}

/** 屋根の形。box の屋根の上端は160で、どの形も170を超えない */
function roof(parent: T.Object3D, shape: Shape, color: string) {
  const paint = lamp(color)
  if (shape === 'dome') {
    // 弧の両端は窓の上の帯の高さに置き、丸みを大きく見せる
    const arc = Array.from({ length: 33 }, (_, i): Point2 => {
      const angle = (i / 32) * Math.PI
      return [57 * Math.cos(angle), 146 + 21 * Math.sin(angle)]
    })
    add(parent, new Piece(extrude(arc, 88, 3), paint), [0, 0, 3])
  }
  if (shape === 'gable') {
    const slopes: Point2[] = [
      [63, 150],
      [63, 153],
      [0, 166.5],
      [-63, 153],
      [-63, 150],
    ]
    add(parent, new Piece(extrude(slopes, 88, 3), paint), [0, 0, 3])
  }
  if (shape === 'ears') {
    for (const side of [-1, 1]) {
      // 下の端は、窓の中に見えないよう、窓の上の帯に隠れる高さにする
      disk(parent, paint, [side * 47, 157.5, 33], 12.5, 22, 5)
      disk(parent, gloss(snow), [side * 47.5, 161, 44], 5.8, 2, 0.8)
    }
  }
}

/** recipe は、窓の台に載せる見本。playable なら、回す取っ手は live.handle にあって Z軸の周りに回り、
    窓の中のカプセルは live.pile に START の順で並ぶ */
export function buildMachine({ color, capsuleColor, shape }: Look, recipe: Recipe, playable = false): Model {
  const body = gloss(color)
  const shell = gloss(capsuleColor)
  const root = new T.Group()
  for (const x of [-36, 36]) panel(root, matte(ink), [x, 2, 0], [20, 4, 61], [2, 1])

  // 胴、奥の壁、左右の壁、屋根。窓の中は空いていて、内側は白く張る
  panel(root, body, [0, 44, -2], [112, 82, 74], [13, 4])
  panel(root, lamp(color), [0, 116, -34], [112, 76, 9], [3, 1.5])
  for (const side of [-1, 1]) panel(root, lamp(color), [side * 52, 116, -2], [8, 76, 74], [3, 1.5])
  panel(root, lamp(color), [0, 149, -2], [112, 7, 75], [3.4, 2.4])
  const top = panel(root, lamp(color), [0, 156, 0], [114, 8, 82], [3.4, 2.4])
  // 丸い屋根と山形の屋根は天板の代わり。天板は面を持たせず、外形の目安にだけ残す
  if (shape === 'dome' || shape === 'gable') top.geometry.index!.array.fill(0)
  // 天板の上の飾りは外形に数えず、どの形も置き方と撮る範囲を同じにする。
  // assemble は見えない物を外形に数えず、live の組は別の立体にする。撮影台は crown を範囲から外す
  const crown = add(root, new T.Group(), [0, 0, 0])
  crown.visible = false
  crown.userData.live = 'crown'
  roof(crown, shape, color)
  panel(root, matte(snow), [0, 116, -28], [97, 70, 3], [3, 0.5])
  for (const side of [-1, 1]) {
    panel(root, { color: snow, lamp: true }, [side * 47.6, 116, 6], [1, 66, 68], [0.5, 0.2])
  }
  panel(root, matte(snow), [0, 84.4, 14], [97, 3, 84], [1, 0.4])

  // 見本を載せる台と、まわりに積んだカプセル。合わせ目の向きは1個ずつ変える
  panel(root, matte(ink), [0, 86, 26], [58, 4, 40], [1.8, 0.8])
  panel(root, gloss(snow), [0, 89, 26], [61, 3.4, 44], [1.6, 0.9])
  START.forEach(({ x, y, z }, i) => {
    const one = add(root, capsule(shell), [x, y, z], [0, 0, i * 137])
    one.scale.setScalar(RADIUS / 50.4)
    if (playable) one.userData.live = 'pile'
  })
  sample(root, recipe)

  // 窓枠と、透明の板
  panel(root, body, [0, 80, 50], [111, 10, 32], [4, 3])
  panel(root, gloss(snow), [0, 84.5, 60], [104, 3, 7], [1.5, 1])
  for (const side of [-1, 1]) panel(root, gloss(snow), [side * 51.5, 116, 48], [5, 66, 26], [2.4, 1.6])
  panel(root, lamp(color), [0, 150, 49], [110, 8, 28], [4, 3])
  panel(root, { color: snow, finish: 'clear' }, [0, 116, 56], [98, 63, 0.8], [1, 0.2])

  // 正面の板と、取り出し口
  panel(root, body, [0, 44, 37], [112, 81, 39], [12, 6])
  panel(root, matte(snow), [0, 56, 56], [107, 48, 4], [7, 1])
  panel(root, matte(ink), [0, 20, 56], [73, 25, 5], [9, 2])
  panel(root, matte(pit), [0, 19, 59], [69, 20, 3], [7, 1.4])
  panel(root, gloss(pit), [0, 21, 60], [65, 13, 2], [5, 1])
  panel(root, body, [0, 11.2, 62], [69, 6, 9], [3, 2.6])
  panel(root, matte(snow), [0, 25, 61.4], [12, 1.6, 0.8], [0.8, 0.2])

  // 取っ手
  const [x, y] = [-14, 56]
  disk(root, body, [x, y, 58.6], 20.8, 3, 1)
  disk(root, matte(ink), [x, y, 60], 17.4, 4, 0.6)
  disk(root, metal(steel), [x, y, 62], 16.4, 4, 1.4)
  const handle = add(root, new T.Group(), [x, y, 68])
  handle.userData.live = 'handle'
  disk(handle, gloss(snow), [0, 0, -2.6], 14.2, 6, 1.6)
  const grip = add(handle, new T.Group(), [0, 0, 0], [0, 0, -29])
  panel(grip, body, [0, 0, 4], [32, 11.4, 11], [5.7, 2.2])
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      panel(grip, matte(snow), [side * (7.8 + i * 1.95), 0, 9.6], [1, 4.2, 0.5], [0.5, 0.15])
    }
  }
  disk(grip, metal(steel), [0, 0, 9.6], 4, 1.4, 0.5)

  // 投入口
  panel(root, matte(ink), [27, 56, 58], [22, 36, 3], [8, 1])
  panel(root, metal(snow), [27, 56, 59.4], [20, 34, 3], [7, 1.1])
  panel(root, matte(ink), [27, 56, 60.6], [7.4, 27.4, 1.4], [3.6, 0.4])
  panel(root, matte(pit), [27, 56, 61.2], [5.4, 25.4, 0.8], [2.6, 0.2])
  face(root, gloss(red), matte(ink), [44, 66, 58.4], 5.2)
  if (playable) {
    // 受け口のふちの奥で止まる
    const ball = add(root, capsule(shell, 'outlet'), [13, 19.4, 57.5])
    ball.userData.live = 'ball'
    ball.scale.setScalar(0.18)
  }
  return assemble(root)
}

export const MACHINE_VIEW: View = { yaw: 5, pitch: 5, lens: 9, zoom: 0.86 }
