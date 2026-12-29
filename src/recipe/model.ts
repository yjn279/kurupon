// 設計図から立体を作る。部品の木を組み、動く所と塗りの違いだけに分けて数個のメッシュにまとめる
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { checkRecipe } from '../../supabase/functions/_shared/recipe/check.ts'
import {
  INKS,
  type FINISHES,
  type Group,
  type Part,
  type Recipe,
} from '../../supabase/functions/_shared/recipe/format.ts'
import { createStage, surfaceMaterial, VIEWS, type Stage, type SurfaceUniforms } from './light.ts'
import { inside, solid, type Inside } from './shapes.ts'

const RADIAN = Math.PI / 180

type Finish = (typeof FINISHES)[number]

/** 粗さ、金属、つやの膜 */
const FINISH: Record<Finish, [rough: number, metal: number, gloss: number]> = {
  matte: [0.46, 0, 0],
  gloss: [0.3, 0, 1],
  metal: [0.24, 1, 0],
  clear: [0.1, 0, 1],
}

/** つや消しの手ざわり。色の id がこの言葉（後ろに数字可）なら、布目、肌の粒、焼き目、短い毛並みが付く */
const TOUCHES = ['cloth', 'skin', 'bake', 'fur']

// 塗りの4つ目の値。型の合わせ目までの距離のほか、合わせ目なし、光をさえぎらない板、印刷、を表す
const NO_SEAM = 90
const LAMP = 600
const PRINT = 1000

/** 光をさえぎる物だけの層 */
export const CASTERS = 1

type Look = {
  color: string
  finish?: Finish
  print?: boolean
  /** TOUCHES の何番目か。1から数え、無ければ0 */
  touch?: number
  /** 前後のまん中に、型の合わせ目が通る */
  seam?: boolean
  /** 光をさえぎらず、となりに色も映さない */
  lamp?: boolean
  /** 印刷する文字と、その幅と高さ */
  label?: { text: string; width: number; height: number }
  inside?: Inside
}

/** 組み立てる前の部品1つ */
export class Piece extends T.Object3D {
  readonly geometry: T.BufferGeometry
  readonly look: Look

  constructor(geometry: T.BufferGeometry, look: Look) {
    super()
    this.geometry = geometry
    this.look = look
  }
}

function lookOf(part: Part, { id, ink, finish = 'matte' }: Recipe['paint'][number]): Look {
  const { k, d, text, role = 'body' } = part
  const print = role === 'print' || k === 'text'
  return {
    color: INKS[ink],
    finish,
    print,
    touch: finish === 'matte' && !print ? TOUCHES.indexOf(id.replace(/\d+$/, '')) + 1 : 0,
    // 型の合わせ目は、丸い本体だけに入る
    seam: role === 'body' && (k === 'ball' || k === 'pill') && Math.min(d[0], d[1]) >= 13,
    label: text === undefined ? undefined : { text, width: d[0], height: d[1] },
    inside: print || finish === 'clear' ? undefined : inside(part),
  }
}

/** 設計図から部品の木を作る。機械の窓のように、ほかの物へ組み込むときにも使う */
export function toPieces(recipe: Recipe): T.Group {
  checkRecipe(recipe)
  const paints = new Map(recipe.paint.map((paint) => [paint.id, paint]))
  const root = new T.Group()

  function place(parent: T.Object3D, { p, r, rep, go }: Group | Part, make: () => T.Object3D) {
    for (let i = 0; i < (rep ? rep[0] || 2 : 1); i++) {
      const copy = new T.Group()
      const node = make()
      if (rep?.[0] === 0 && i) copy.scale.x = -1
      if (rep?.length === 1 && rep[0]) copy.rotation.y = (i * 2 * Math.PI) / rep[0]
      if (rep?.length === 4) copy.position.set(rep[1], rep[2], rep[3]).multiplyScalar(i)
      if (p) node.position.set(p[0], p[1], p[2])
      if (r) node.rotation.set(r[0] * RADIAN, r[1] * RADIAN, r[2] * RADIAN)
      if (go === 'push' || go === 'both') node.userData.live = 'push'
      if (go === 'fixed') node.userData.live = 'fixed'
      if (go === 'light' || go === 'both') node.userData.light = true
      parent.add(copy.add(node))
    }
  }
  function placeParts(parent: T.Object3D, group?: string) {
    for (const part of recipe.parts.filter(({ g }) => g === group)) {
      const geometry = part.k === 'text' ? new T.PlaneGeometry(part.d[0], part.d[1]) : solid(part)
      const look = lookOf(part, paints.get(part.c)!)
      place(parent, part, () => new Piece(geometry, look))
    }
  }
  placeParts(root)
  for (const group of recipe.groups) {
    place(root, group, () => {
      const node = new T.Group()
      placeParts(node, group.id)
      return node
    })
  }
  return root
}

function lettering({ text, width, height }: NonNullable<Look['label']>) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = Math.max(128, Math.min(1024, (1024 * height) / width))
  const context = canvas.getContext('2d')!
  context.font = '800 160px system-ui, sans-serif'
  context.fillStyle = '#fff'
  const size = context.measureText(text)
  const left = size.actualBoundingBoxLeft + 1
  const top = size.actualBoundingBoxAscent + 1
  context.scale(
    canvas.width / (left + size.actualBoundingBoxRight + 1),
    canvas.height / (top + size.actualBoundingBoxDescent + 1),
  )
  context.fillText(text, left, top)
  const texture = new T.CanvasTexture(canvas)
  texture.anisotropy = 8
  return texture
}

export type Model = {
  /** 底は Y=0、幅と奥行きの中心は原点 */
  object: T.Group
  /** 最長の辺 */
  size: number
  silhouette: boolean
  stage: Stage
  /** 光る所の強さ。0〜1 */
  glow: T.IUniform<number>
  /** 動く所を、名前ごとに */
  live: Record<string, T.Group[]>
  dispose: () => void
}

/** いっしょに動く部品のまとまり */
type Host = {
  group: T.Group
  /** 動かす前の置き場所 */
  rest: T.Matrix4
  batches: Map<string, { look: Look; lit: boolean; list: T.BufferGeometry[] }>
}

/** 部品の木を、描ける立体にまとめる */
export function assemble(source: T.Group, { silhouette = false } = {}): Model {
  const whole = new T.Box3().setFromObject(source, true)
  const middle = whole.getCenter(new T.Vector3())
  source.position.sub(new T.Vector3(middle.x, whole.min.y, middle.z))
  source.updateMatrixWorld(true)

  const pieces: { piece: Piece; node: T.Object3D | null; lit: boolean; box: T.Box3 }[] = []
  source.traverse((piece) => {
    if (!(piece instanceof Piece)) return
    let node: T.Object3D | null = null
    let lit = false
    for (let parent: T.Object3D | null = piece; parent; parent = parent.parent) {
      if (parent.userData.live) node ??= parent
      lit ||= parent.userData.light === true
    }
    pieces.push({ piece, node, lit, box: new T.Box3().setFromObject(piece) })
  })

  const object = new T.Group()
  const live: Model['live'] = {}
  const hosts = new Map<T.Object3D | null, Host>()
  function hostOf(node: T.Object3D | null): Host {
    const known = hosts.get(node)
    if (known) return known
    const group = new T.Group()
    if (node) {
      node.matrixWorld.decompose(group.position, group.quaternion, group.scale)
      group.userData.home = group.position.clone()
      // 押すと、組はその組自身の奥へ、部品は入っている組の奥へ動く
      group.userData.back = new T.Vector3(0, 0, -1).transformDirection(
        (node instanceof Piece ? node.parent! : node).matrixWorld,
      )
      ;(live[node.userData.live] ??= []).push(group)
    }
    const host: Host = { group, rest: node ? node.matrixWorld.clone() : new T.Matrix4(), batches: new Map() }
    object.add(group)
    hosts.set(node, host)
    return host
  }

  // いっしょに動くほかの部品の中に、すっかり埋もれた三角形を除く
  const covers = pieces.flatMap(({ piece, node, box }) =>
    piece.look.inside
      ? [{ piece, node, box, inside: piece.look.inside, back: piece.matrixWorld.clone().invert() }]
      : [],
  )
  function trim({ piece, node, box }: (typeof pieces)[number], geometry: T.BufferGeometry) {
    const { position } = geometry.attributes
    const points = Array.from({ length: position.count }, (_, i) =>
      new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(piece.matrixWorld),
    )
    const local = new T.Vector3()
    let index = Array.from(geometry.index!.array)
    for (const cover of covers) {
      if (cover.piece === piece || cover.node !== node || !cover.box.intersectsBox(box)) continue
      const deep = points.map((point) => {
        if (!cover.box.containsPoint(point)) return false
        const { x, y, z } = local.copy(point).applyMatrix4(cover.back)
        return cover.inside(x, y, z)
      })
      index = index.filter((_, i) => {
        const first = i - (i % 3)
        return !(deep[index[first]] && deep[index[first + 1]] && deep[index[first + 2]])
      })
    }
    geometry.setIndex(index)
  }

  for (const entry of pieces) {
    const { piece, node, lit } = entry
    const { finish = 'matte', print, touch = 0, seam, lamp, label } = piece.look
    if (silhouette && print) continue
    const { rest, batches } = hostOf(node)
    const geometry = piece.geometry.clone()
    const { position } = geometry.attributes
    const { count } = position
    if (!geometry.index) geometry.setIndex(Array.from({ length: count }, (_, i) => i))
    trim(entry, geometry)
    const color = new T.Color(piece.look.color)
    const tint = new Float32Array(count * 3)
    const coat = new Float32Array(count * 4)
    for (let i = 0; i < count; i++) {
      tint.set([color.r, color.g, color.b], i * 3)
      coat.set([...FINISH[finish], print ? PRINT : lamp ? LAMP : seam ? position.getZ(i) : NO_SEAM], i * 4)
    }
    geometry.setAttribute('tint', new T.BufferAttribute(tint, 3))
    geometry.setAttribute('coat', new T.BufferAttribute(coat, 4))
    geometry.setAttribute('touch', new T.BufferAttribute(new Float32Array(count).fill(touch), 1))
    if (!label) geometry.deleteAttribute('uv')
    const matrix = rest.clone().invert().multiply(piece.matrixWorld)
    geometry.applyMatrix4(matrix)
    // 左右を返した部品は、面の表裏を戻す
    if (matrix.determinant() < 0) {
      const index = geometry.index!.array
      for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]]
    }
    const key = JSON.stringify([finish === 'clear', lit, label])
    if (!batches.has(key)) batches.set(key, { look: piece.look, lit, list: [] })
    batches.get(key)!.list.push(geometry)
  }

  const size = whole.getSize(new T.Vector3())
  const stage = createStage(new T.Vector3(0, size.y / 2, 0), (size.length() / 2) * 1.04)
  const glow = { value: 0 }
  const owned: { dispose: () => void }[] = []
  for (const { group, rest, batches } of hosts.values()) {
    for (const { look, lit, list } of batches.values()) {
      const clear = look.finish === 'clear'
      const geometry = mergeGeometries(list)
      const uniforms: SurfaceUniforms = { ...stage, rest: { value: rest }, glow: lit ? glow : { value: 0 } }
      if (look.label) {
        uniforms.label = { value: lettering(look.label) }
        owned.push(uniforms.label.value)
      }
      const material = silhouette
        ? new T.MeshBasicMaterial({ color: new T.Color().setStyle(INKS.ink, T.LinearSRGBColorSpace) })
        : surfaceMaterial(uniforms, clear)
      const mesh = new T.Mesh(geometry, material)
      mesh.renderOrder = clear ? 3 : look.label ? 2 : 1
      mesh.frustumCulled = false
      group.add(mesh)
      owned.push(geometry, material)
      if (clear || look.label) continue
      // 全方向からの像を一度に撮るための写し
      const caster = new T.InstancedMesh(geometry, undefined, VIEWS)
      caster.layers.set(CASTERS)
      caster.frustumCulled = false
      group.add(caster)
      owned.push(caster)
    }
  }
  return {
    object,
    size: Math.max(size.x, size.y, size.z),
    silhouette,
    stage,
    glow,
    live,
    dispose: () => owned.forEach((item) => item.dispose()),
  }
}

/** 触ると反応する品。react は反応の進み具合を 0〜1 で受け取り、0 と 1 で元の姿になる。撮影台に置いてから呼ぶ */
export type Toy = Model & { react: (progress: number) => void }

export function buildToy(recipe: Recipe, options?: { silhouette?: boolean }): Toy {
  const model = assemble(toPieces(recipe), options)
  const { object, size, live, glow } = model
  // 台座があるときは、残りの部品だけを床の中心で揺らす
  const fixed = live.fixed
  const rocker = fixed ? new T.Group() : object
  if (fixed) {
    for (const part of [...object.children]) {
      if (!fixed.some((base) => base === part)) rocker.add(part)
    }
    object.add(rocker)
  }
  function react(progress: number) {
    const t = Math.max(0, Math.min(1, progress))
    const strength = t < 1 ? Math.sin(t * Math.PI) : 0
    if (recipe.touch === 'rock') rocker.rotation.z = 0.16 * Math.cos(3.5 * Math.PI * t) * strength
    if (recipe.touch === 'hop') object.position.y = 0.17 * size * 4 * t * (1 - t)
    if (recipe.touch === 'press') {
      for (const { position, userData } of live.push) {
        position.copy(userData.home).addScaledVector(userData.back, (recipe.stroke ?? 1.6) * strength)
      }
    }
    if (recipe.touch === 'press' || recipe.touch === 'flash') glow.value = strength
  }
  return { ...model, react }
}
