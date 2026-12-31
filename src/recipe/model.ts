// 設計図から立体を作る。部品の木を組み、動く所と塗りの違いだけに分けて数個のメッシュにまとめる
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { checkRecipe } from '../../supabase/functions/_shared/recipe/check.ts'
import {
  INKS,
  type Act,
  type FINISHES,
  type Group,
  type Part,
  type Recipe,
} from '../../supabase/functions/_shared/recipe/format.ts'
import { createStage, surfaceMaterial, VIEWS, type Stage, type SurfaceUniforms } from './light.ts'
import { inside, solid, type Inside } from './shapes.ts'

const RADIAN = Math.PI / 180

type Finish = (typeof FINISHES)[number]

/** 粗さ、金属、つやの膜。つやが2の仕上げは、表示の文字のように自分で光る */
const FINISH: Record<Finish, [rough: number, metal: number, gloss: number]> = {
  matte: [0.46, 0, 0],
  gloss: [0.3, 0, 1],
  metal: [0.24, 1, 0],
  clear: [0.1, 0, 1],
  glow: [0.3, 0, 2],
}

/** つや消しの手ざわり。色の id がこの言葉（後ろに数字可）なら、布目、肌の粒、焼き目、短い毛並みが付く */
const TOUCHES = ['cloth', 'skin', 'bake', 'fur']

// 塗りの4つ目の値。光をさえぎらない板と、印刷を見分ける
const LAMP = 600
const PRINT = 1000

/** 光をさえぎる物だけの層 */
export const CASTERS = 1

type Look = {
  color: string
  finish?: Finish
  print?: boolean
  /** 景品の部品。機械とは別の明かりで描く */
  prize?: boolean
  /** TOUCHES の何番目か。1から数え、無ければ0 */
  touch?: number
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
  const { k, d, text, role } = part
  const print = role === 'print' || k === 'text'
  return {
    color: INKS[ink],
    finish,
    print,
    prize: true,
    touch: finish === 'matte' && !print ? TOUCHES.indexOf(id.replace(/\d+$/, '')) + 1 : 0,
    label: text === undefined ? undefined : { text, width: d[0], height: d[1] },
    inside: print || finish === 'clear' ? undefined : inside(part),
  }
}

/** 設計図から部品の木を作る。機械の窓のように、ほかの物へ組み込むときにも使う */
export function toPieces(recipe: Recipe): T.Group {
  checkRecipe(recipe)
  const paints = new Map(recipe.paint.map((paint) => [paint.id, paint]))
  const root = new T.Group()
  const acts = recipe.acts ?? []
  // 組を指定しない光は、品全体が光る
  if (acts.some(({ do: motion, g }) => motion === 'light' && !g)) root.userData.light = true
  // 指の所がへこむのは、へこむ仕掛けの組か、組を指定しなければ品全体
  if (acts.some(({ do: motion, g }) => motion === 'squish' && !g)) root.userData.soft = true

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
    const act = acts.findIndex(({ g, alt }) => g?.includes(group.id) || alt?.includes(group.id))
    const alt = act >= 0 && acts[act].alt?.includes(group.id) === true
    let copy = 0
    place(root, group, () => {
      const node = new T.Group()
      placeParts(node, group.id)
      if (act >= 0) {
        node.userData.joint = { act, order: (alt ? acts[act].alt : acts[act].g)!.indexOf(group.id), copy: copy++, alt }
        node.visible = !alt
        if (acts[act].do === 'light') node.userData.light = true
        if (acts[act].do === 'squish') node.userData.soft = true
      }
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
  const left = size.actualBoundingBoxLeft + 4
  const top = size.actualBoundingBoxAscent + 4
  context.scale(
    canvas.width / (left + size.actualBoundingBoxRight + 4),
    canvas.height / (top + size.actualBoundingBoxDescent + 4),
  )
  context.lineWidth = 5
  context.strokeStyle = '#fff'
  context.lineJoin = 'round'
  context.strokeText(text, left, top)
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
  /** 景品を撮る角度。設計図が省いた分は、撮影台の角度を使う */
  pose?: Pick<Recipe, 'yaw' | 'pitch'>
  stage: Stage
  /** 光る所の強さ。0〜1 */
  glow: T.IUniform<number>
  /** 動く所を、名前ごとに */
  live: Record<string, T.Group[]>
  /** 仕掛けの組ごとのまとまり。userData.act が何番目の仕掛けか */
  joints: T.Group[]
  dispose: () => void
}

/** いっしょに動く部品のまとまり */
type Host = {
  group: T.Group
  /** 動かす前の置き場所 */
  rest: T.Matrix4
  batches: Map<string, { look: Look; lit: boolean; soft: boolean; list: T.BufferGeometry[] }>
}

/** 見えている部分を囲む箱。alt の組は、休みの姿では隠れている */
export function shownBox(object: T.Object3D) {
  object.updateWorldMatrix(true, true)
  const box = new T.Box3()
  object.traverseVisible((part) => {
    if ('geometry' in part) box.expandByObject(part, true)
  })
  return box
}

/** 部品の木を、描ける立体にまとめる */
export function assemble(source: T.Group, { silhouette = false } = {}): Model {
  const whole = shownBox(source)
  const middle = whole.getCenter(new T.Vector3())
  source.position.sub(new T.Vector3(middle.x, whole.min.y, middle.z))
  source.updateMatrixWorld(true)

  const pieces: { piece: Piece; node: T.Object3D | null; lit: boolean; soft: boolean; box: T.Box3 }[] = []
  source.traverse((piece) => {
    if (!(piece instanceof Piece)) return
    let node: T.Object3D | null = null
    let lit = false
    let soft = false
    for (let parent: T.Object3D | null = piece; parent; parent = parent.parent) {
      if (parent.userData.live || parent.userData.joint) node ??= parent
      lit ||= parent.userData.light === true
      soft ||= parent.userData.soft === true
    }
    pieces.push({ piece, node, lit, soft, box: new T.Box3().setFromObject(piece) })
  })

  const object = new T.Group()
  const live: Model['live'] = {}
  const joints: T.Group[] = []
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
      if (node.userData.live) (live[node.userData.live] ??= []).push(group)
      if (node.userData.joint) {
        Object.assign(group.userData, node.userData.joint)
        group.visible = node.visible
        joints.push(group)
      }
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
    const { piece, node, lit, soft } = entry
    const { finish = 'matte', print, touch = 0, lamp, label } = piece.look
    if (silhouette && print) {
      // 仕掛けの支点は組から作るので、印刷だけの組も残す
      if (node?.userData.joint) hostOf(node)
      continue
    }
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
      coat.set([...FINISH[finish], print ? PRINT : lamp ? LAMP : 0], i * 4)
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
    const key = JSON.stringify([finish === 'clear', lit, label, piece.look.prize])
    if (!batches.has(key)) batches.set(key, { look: piece.look, lit, soft, list: [] })
    batches.get(key)!.list.push(geometry)
  }

  const size = whole.getSize(new T.Vector3())
  const stage = createStage(new T.Vector3(0, size.y / 2, 0), (size.length() / 2) * 1.04)
  const glow = { value: 0 }
  const owned: { dispose: () => void }[] = []
  for (const { group, rest, batches } of hosts.values()) {
    for (const { look, lit, soft, list } of batches.values()) {
      const clear = look.finish === 'clear'
      const geometry = mergeGeometries(list)
      const uniforms: SurfaceUniforms = {
        ...stage,
        rest: { value: rest },
        glow: lit ? glow : { value: 0 },
        push: soft ? stage.push : { value: new T.Vector4() },
      }
      if (look.label) {
        uniforms.label = { value: lettering(look.label) }
        owned.push(uniforms.label.value)
      }
      const material = silhouette
        ? new T.MeshBasicMaterial({ color: new T.Color().setStyle(INKS.ink, T.LinearSRGBColorSpace) })
        : surfaceMaterial(uniforms, clear, look.prize === true)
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
    joints,
    dispose: () => owned.forEach((item) => item.dispose()),
  }
}

type Motion = Act['do']

/** 回る仕掛けが、1回で回る周の数 */
const SPINS = 3
/** へこむ仕掛けが、いちばん深くつぶれる割合 */
const SQUASH = 0.25

/** 指の所のへこみの、広がりと深さ。品の大きさを1とする */
const DENT = { around: 0.34, deep: 0.2 }

/** 行って、行き過ぎて戻る。t が 0 と 1 で休み */
function bounce(t: number) {
  if (t < 0.3) return Math.sin((t / 0.3) * (Math.PI / 2))
  const u = (t - 0.3) / 0.7
  return Math.cos(2.5 * Math.PI * u) * (1 - u) ** 2
}
const smooth = (t: number) => t * t * (3 - 2 * t)

/** 1回触った時の動き。時間の割合 t（0〜1）から、move に渡す値を返す。
    open と swap は休みから切り替わった姿までで、戻すときは 1 から引く */
export const CURVES: Record<Motion, (t: number) => number> = {
  swing: bounce,
  squish: bounce,
  // 開き切る所で、少しはね返る
  open: (t) => (t < 0.7 ? smooth(t / 0.7) : 1 - 0.09 * Math.sin((Math.PI * (t - 0.7)) / 0.3)),
  // 1 は回り切った姿で、休みと同じ向き
  spin: (t) => 1 - (1 - t) ** 3,
  swap: () => 1,
  light: (t) => (t < 1 ? Math.sin(t * Math.PI) : 0),
}

/** 描く範囲を決めるために調べる、move の値 */
const REACH: Record<Motion, number[]> = {
  swing: [1, -0.4],
  squish: [1, -0.4],
  open: [1],
  spin: Array.from({ length: 7 }, (_, i) => (i + 1) / 8 / SPINS),
  swap: [1],
  light: [],
}

/** 仕掛けの支点を作り、値から姿を決める関数を返す */
function rig({ object, joints, glow }: Model, acts: Act[]) {
  const movers = acts.map((): T.Object3D[] => [])
  object.updateMatrixWorld(true)
  acts.forEach(({ g }, act) => {
    if (!g) return
    const own = joints.filter(({ userData }) => userData.act === act && !userData.alt)
    // 支点は先頭の組。繰り返した組は、同じ番目の写しの支点で動く
    const pivots = own
      .filter(({ userData }) => userData.order === 0)
      .map((first) => {
        const pivot = new T.Group()
        first.matrixWorld.decompose(pivot.position, pivot.quaternion, pivot.scale)
        const mover = new T.Group()
        object.add(pivot.add(mover))
        pivot.updateMatrixWorld(true)
        movers[act].push(mover)
        return mover
      })
    for (const joint of own) pivots[joint.userData.copy % pivots.length].attach(joint)
  })
  // 組を指定しない仕掛けは、ほかの仕掛けも載せて、品ごと足元を支点に動く
  acts.forEach(({ do: motion, g }, act) => {
    if (g || motion === 'swap' || motion === 'light') return
    const mover = new T.Group()
    if (object.children.length) mover.add(...object.children)
    object.add(mover)
    movers[act].push(mover)
  })

  return function move(act: number, value: number) {
    const { do: motion, r = [0, 0, 0], p = [0, 0, 0] } = acts[act]
    if (motion === 'light') glow.value = Math.max(0, Math.min(1, value))
    if (motion === 'swap') {
      for (const joint of joints) if (joint.userData.act === act) joint.visible = joint.userData.alt === value >= 0.5
    }
    for (const mover of movers[act]) {
      if (motion === 'swing' || motion === 'open') {
        mover.position.set(p[0], p[1], p[2]).multiplyScalar(value)
        mover.rotation.set(r[0] * value * RADIAN, r[1] * value * RADIAN, r[2] * value * RADIAN)
      }
      if (motion === 'spin') {
        const axis = new T.Vector3(r[0], r[1], r[2]).normalize()
        mover.quaternion.setFromAxisAngle(axis, 2 * Math.PI * SPINS * value)
      }
      if (motion === 'squish') {
        const wide = 1 + (SQUASH / 2) * value
        mover.scale.set(wide, 1 - SQUASH * value, wide)
      }
    }
  }
}

/** 触ると反応する品。撮影台に置いてから動かす */
export type Toy = Model & {
  /** touch の反応。進み具合を 0〜1 で受け取り、0 と 1 で元の姿になる */
  react: (progress: number) => void
  /** acts の act 番目の仕掛けを、value の姿にする。0 が休み、1 が動き切った姿。
      swing と open は r と p の value 倍、spin は回り切るまでの割合、squish は深さ、swap は 0.5 以上で入れ替わり、light は明るさ */
  move: (act: number, value: number) => void
  /** 指の所 at を、面の向き normal へ value の深さだけへこませる。負ならふくらむ */
  dent: (at: T.Vector3, normal: T.Vector3, value: number) => void
  /** いちばん大きく動いた姿を順に作って visit を呼び、休みの姿にする */
  reach: (visit: () => void) => void
}

export function buildToy(recipe: Recipe, options?: { silhouette?: boolean }): Toy {
  const model = assemble(toPieces(recipe), options)
  // となりの色が映るのは透ける樹脂だけ。無ければ、奥行きだけを撮る
  model.stage.depthOnly.value = !recipe.paint.some(({ finish }) => finish === 'clear')
  const { object, size, live, glow } = model
  const acts = recipe.acts ?? []
  const move = rig(model, acts)
  function reach(visit: () => void) {
    if (!recipe.acts) {
      // 揺れは左右に大きく傾く2点。跳ねる品と押せる品は、2つ目がほぼ動ききった所になる
      for (const progress of [0, 0.27, 0.54]) {
        react(progress)
        visit()
      }
      react(0)
      return
    }
    // 2つの仕掛けは、重ねた姿も調べる
    function each(act: number) {
      if (act === acts.length) return visit()
      for (const value of [0, ...REACH[acts[act].do]]) {
        move(act, value)
        each(act + 1)
      }
      move(act, 0)
    }
    each(0)
  }
  function react(progress: number) {
    if (recipe.acts) return
    const t = Math.max(0, Math.min(1, progress))
    const strength = t < 1 ? Math.sin(t * Math.PI) : 0
    if (recipe.touch === 'rock') object.rotation.z = 0.16 * Math.cos(3.5 * Math.PI * t) * strength
    if (recipe.touch === 'hop') object.position.y = 0.17 * size * 4 * t * (1 - t)
    if (recipe.touch === 'press') {
      for (const { position, userData } of live.push) {
        position.copy(userData.home).addScaledVector(userData.back, (recipe.stroke ?? 1.6) * strength)
      }
    }
    if (recipe.touch === 'press' || recipe.touch === 'flash') glow.value = strength
  }
  function dent(at: T.Vector3, normal: T.Vector3, value: number) {
    model.stage.dent.value.set(at.x, at.y, at.z, DENT.around * size)
    model.stage.push.value.set(normal.x, normal.y, normal.z, DENT.deep * size * value)
  }
  return { ...model, react, move, dent, reach, pose: { yaw: recipe.yaw, pitch: recipe.pitch } }
}

/** 指の当たった所。act は仕掛けの番号、normal は目の側を向く面の向き */
export type Touch = { act: number; at: T.Vector3; normal: T.Vector3 }

/** 指の先と、そのまわり。指の当たりの半径を1とする */
const FINGERTIP: [x: number, y: number][] = [
  [0, 0],
  ...[0.5, 1].flatMap((far) =>
    Array.from({ length: 8 }, (_, i): [number, number] => [
      far * Math.cos((i * Math.PI) / 4),
      far * Math.sin((i * Math.PI) / 4),
    ]),
  ),
]

/** 線が最初に当たる、見えている面 */
function surface(object: T.Object3D, { origin, direction }: T.Ray) {
  const shown = (node: T.Object3D | null): boolean => !node || (node.visible && shown(node.parent))
  const hit = new T.Raycaster(origin, direction).intersectObject(object).find((one) => shown(one.object))
  if (!hit) return null
  const normal = hit.face!.normal.clone().transformDirection(hit.object.matrixWorld)
  if (normal.dot(direction) > 0) normal.negate()
  return { act: hit.object.parent!.userData.act as number | undefined, at: hit.point, normal }
}

/** 指で触れた仕掛け。ray は、指の先から x, y だけずれた所へ目から伸ばした線。
    組を指定した仕掛けは、指のまわりに掛かっていれば、品全体の仕掛けより先に選ぶ。どれにも当たらなければ null */
export function pick(object: T.Object3D, acts: Act[], ray: (x: number, y: number) => T.Ray): Touch | null {
  object.updateMatrixWorld(true)
  const whole = acts.findIndex(({ g }) => !g)
  let body: Touch | null = null
  for (const [x, y] of FINGERTIP) {
    const hit = surface(object, ray(x, y))
    if (!hit) continue
    const { act, at, normal } = hit
    if (act !== undefined && acts[act].g) return { act, at, normal }
    if (whole >= 0) body ??= { act: whole, at, normal }
  }
  return body
}

/** 指を使わずに動かす時の当たり所。仕掛けの組の中心か、品の中心を、目から見た面 */
export function spot({ object, joints }: Toy, act: number, eye: T.Vector3): Touch {
  object.updateMatrixWorld(true)
  const own = joints.filter(({ userData, visible }) => userData.act === act && visible)
  const box = new T.Box3()
  for (const part of own.length ? own : [object]) box.union(shownBox(part))
  const center = box.getCenter(new T.Vector3())
  const toward = center.clone().sub(eye).normalize()
  const hit = surface(object, new T.Ray(eye, toward))
  return { act, at: hit?.at ?? center, normal: hit?.normal ?? toward.negate() }
}
