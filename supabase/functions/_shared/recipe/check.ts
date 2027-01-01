// 設計図が描ける物かを確かめる。外の部品は使わない
import { LIMITS, matches, RECIPE_SCHEMA, type Act, type Group, type Part, type Recipe } from './format.ts'

type Point = number[]

function fail(reason: string): never {
  throw new Error(`設計図 / ${reason}`)
}

const within = (value: number, [min, max]: readonly [number, number]) => value >= min && value <= max

const isId = (id: string) => /^[a-z][a-z0-9]*$/.test(id) && id.length <= LIMITS.idLength

const chunks = (values: number[], size: number) =>
  Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, i * size + size))

const vector = (values: number[] | undefined, max: number) =>
  values === undefined || (values.length === 3 && values.every((v) => Math.abs(v) <= max))

/** 位置、角度、繰り返しを確かめて、元を含む個数を返す */
function copies({ p, r, rep }: Group | Part): number {
  if (!vector(p, LIMITS.coordinate) || !vector(r, LIMITS.angle)) fail('位置か角度')
  if (rep === undefined) return 1
  if (rep.length === 1 && rep[0] === 0) return 2
  const [count, ...step] = rep
  const stepped = rep.length === 4 && step.some(Boolean) && step.every((v) => Math.abs(v) <= LIMITS.coordinate)
  if ((rep.length === 1 || stepped) && Number.isInteger(count) && within(count, LIMITS.copies)) return count
  fail('繰り返し')
}

function rotate([x, y, z]: Point, degrees: Point = [0, 0, 0]): Point {
  const [a, b, c] = degrees.map((d) => (d * Math.PI) / 180)
  const { cos, sin } = Math
  const X = cos(c) * x - sin(c) * y
  const Y = sin(c) * x + cos(c) * y
  const Z = cos(b) * z - sin(b) * X
  return [cos(b) * X + sin(b) * z, cos(a) * Y - sin(a) * Z, sin(a) * Y + cos(a) * Z]
}

/** 部品か組の座標系の点を、繰り返しの i 番目の親の座標へ移す */
function place({ p, r, rep }: { p?: number[]; r?: number[]; rep?: number[] }, point: Point, i: number) {
  const q = rotate(point, r).map((v, axis) => v + (p?.[axis] ?? 0))
  if (!i || !rep) return q
  if (!rep[0]) return [-q[0], q[1], q[2]]
  if (rep.length === 1) return rotate(q, [0, (360 * i) / rep[0], 0])
  return q.map((v, axis) => v + i * rep[axis + 1])
}

function checkPolygon(points: Point[]) {
  const n = points.length
  const orient = ([x, y]: Point, [u, v]: Point, [a, b]: Point) => (u - x) * (b - y) - (v - y) * (a - x)
  if (new Set(points.map((p) => p.join())).size !== n) fail('輪郭の頂点が重複しています')
  if (Math.abs(points.reduce((sum, p, i) => sum + orient([0, 0], p, points[(i + 1) % n]), 0)) < 1e-7) {
    fail('輪郭に面積がありません')
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      const a = points[i]
      const b = points[i + 1]
      const c = points[j]
      const d = points[(j + 1) % n]
      const overlap = [0, 1].every(
        (k) => Math.max(a[k], b[k]) >= Math.min(c[k], d[k]) && Math.max(c[k], d[k]) >= Math.min(a[k], b[k]),
      )
      if (overlap && orient(a, b, c) * orient(a, b, d) <= 0 && orient(c, d, a) * orient(c, d, b) <= 0) {
        fail('輪郭が交差しています')
      }
    }
  }
}

/** 部品の寸法と点列を確かめて、部品の座標系での外接箱（中心と半分の幅）を返す */
function bounds({ k, d, text }: Part): [center: Point, half: Point] {
  if (d.length === 0 || d.some((v) => Math.abs(v) > LIMITS.angle)) fail('寸法')
  if (k !== 'text' && text !== undefined) fail('文字はtextだけ')
  const [x, y, z, t, f] = d
  // 寸法の数が count 個で、先頭の lengths 個が長さ
  const sized = (count: number, lengths: number) =>
    d.length === count && d.slice(0, lengths).every((v) => within(v, LIMITS.length))
  const centered = (...size: number[]): [Point, Point] => [[0, 0, 0], size.map((v) => v / 2)]

  if (k === 'box' && sized(5, 3) && t >= 0 && t <= Math.min(x, y) / 2 && f >= 0 && f <= Math.min(t, z / 2)) {
    return centered(x, y, z)
  }
  if (k === 'ball' && (sized(3, 3) || (sized(4, 3) && within(t, LIMITS.ballRoundness)))) return centered(x, y, z)
  if (k === 'pill' && sized(2, 2) && x <= y) return centered(x, y, x)
  if (k === 'cone' && sized(4, 3) && t >= 0 && t <= Math.min(x, y, z / 2)) {
    return centered(2 * Math.max(x, y), z, 2 * Math.max(x, y))
  }
  if (k === 'hoop' && x > y && (sized(2, 2) || (sized(3, 2) && within(z, LIMITS.hoopArc)))) {
    return centered(2 * (x + y), 2 * y, 2 * (x + y))
  }
  const printable = text !== undefined && /^[^\s\x00-\x1f]+$/u.test(text) && [...text].length <= LIMITS.textLength
  if (k === 'text' && sized(2, 2) && printable) return centered(x, y, 0)

  if (d.some((v) => Math.abs(v) > LIMITS.coordinate)) fail('点の範囲')
  let path: Point[] | undefined
  if (k === 'tube' && x > 0 && d.length % 3 === 1 && within((d.length - 1) / 3, LIMITS.tubePoints)) {
    path = chunks(d.slice(1), 3)
  }
  if (k === 'turn' && d.length % 2 === 0 && within(d.length / 2, LIMITS.turnPoints)) {
    path = chunks(d, 2)
    if (path.some(([r]) => r < 0) || !path.some(([r]) => r > 0) || path.every(([, h]) => h === y)) fail('回転断面')
  }
  if (k === 'cut' && d.length % 2 === 0 && within((d.length - 2) / 2, LIMITS.cutPoints) && y >= 0 && x > 2 * y) {
    path = chunks(d.slice(2), 2)
    checkPolygon(path)
  }
  if (!path || path.some((p, i) => i > 0 && p.every((v, axis) => v === path[i - 1][axis]))) {
    fail(`${k} の寸法か点列`)
  }

  const center: Point = []
  const half: Point = []
  for (let axis = 0; axis < 3; axis++) {
    const values = path.map((p) => p[axis] ?? 0)
    let min = Math.min(...values)
    let max = Math.max(...values)
    // 回転体の横幅は、半径の最大値
    if (k === 'turn' && axis !== 1) {
      max = Math.max(...path.map(([r]) => r))
      min = -max
    }
    const margin = k === 'tube' ? x : k === 'cut' ? (axis === 2 ? x / 2 : y) : 0
    center.push((min + max) / 2)
    half.push((max - min) / 2 + margin)
  }
  return [center, half]
}

const nonzero = (values: number[] | undefined) => values?.some(Boolean) === true

/** 軸にそろった箱を、下の角と上の角で表す */
type Span = [low: Point, high: Point]

/** span の中の点が、pivot を支点にした仕掛けで通りうる範囲を、広めに見積もる。
    入れ替わる仕掛けと光る仕掛けは、広がらない */
function swept([low, high]: Span, pivot: Point, { do: motion, r = [0, 0, 0], p = [0, 0, 0] }: Act): Span {
  if (motion === 'swap' || motion === 'light') return [low, high]
  // 回る角度は3成分の和を超えない。spin は1周する
  const turn = motion === 'spin' ? 180 : Math.min(180, r.reduce((sum, v) => sum + Math.abs(v), 0))
  const shift = motion === 'spin' ? 0 : Math.hypot(...p)
  const radius = Math.hypot(...pivot.map((o, axis) => Math.max(Math.abs(low[axis] - o), Math.abs(high[axis] - o))))
  // へこむ点は、支点からの距離の4分の1より遠くへは動かない
  if (motion === 'squish') return [low.map((v) => v - radius / 4), high.map((v) => v + radius / 4)]
  // 回った点は、元の場所から弦の長さより遠くへ行かず、支点から radius より遠くへも行かない
  const chord = 2 * radius * Math.sin((turn * Math.PI) / 360)
  return [
    low.map((v, axis) => Math.max(v - chord, pivot[axis] - radius) - shift),
    high.map((v, axis) => Math.min(v + chord, pivot[axis] + radius) + shift),
  ]
}

/** 部品の角1つと、その部品が入る組の何番目の写しか */
type Corner = { point: Point; g?: string; copy: number }

/** 動いた姿が、休みの姿に対して大きすぎないか。描く範囲と画素の数は、この比で決まる */
function checkReach(acts: Act[], groups: Map<string, Group>, corners: Corner[], [low, high]: Span) {
  const center = low.map((v, axis) => (v + high[axis]) / 2)
  // 回転の計算の誤差を見込む
  const limit = LIMITS.reach * Math.max(...high.map((v, axis) => v - low[axis])) + 0.001
  // 組を指定しない仕掛けの支点は足元
  const foot = [center[0], low[1], center[2]]
  for (const { point, g, copy } of corners) {
    let span: Span = [point, point]
    const own = acts.find((act) => g !== undefined && act.g?.includes(g))
    if (own) {
      // 支点は先頭の組の原点。繰り返した組は、同じ番目の写しの原点
      const first = groups.get(own.g![0])!
      span = swept(span, place(first, [0, 0, 0], copy % copies(first)), own)
    }
    // 組を指定しない仕掛けは、組の動きの外側で、順に重なる
    for (const act of acts) if (!act.g) span = swept(span, foot, act)
    if (span.some((side) => side.some((v, axis) => Math.abs(v - center[axis]) > limit))) fail('動いた姿の大きさ')
  }
}

/** 仕掛けを確かめて、休みの姿で隠れている組を返す */
function checkActs({ touch, stroke, acts, parts }: Recipe, groups: Map<string, Group>): Set<string> {
  const hidden = new Set<string>()
  if ((touch === undefined) === (acts === undefined)) fail('touch か acts のどちらか一方')
  if (!acts) return hidden
  if (!within(acts.length, LIMITS.acts) || new Set(acts.map((act) => act.do)).size !== acts.length) fail('仕掛けの数か種類')
  if (stroke !== undefined || [...parts, ...groups.values()].some(({ go }) => go)) fail('acts では stroke と go は使えない')
  const taken = new Set<string>()
  for (const { do: motion, g, alt, r, p } of acts) {
    for (const ids of [g, alt]) {
      if (!ids) continue
      if (!ids.length) fail('仕掛けの組が空')
      for (const id of ids) {
        if (!groups.has(id) || taken.has(id)) fail('仕掛けの組')
        taken.add(id)
      }
    }
    if ((motion === 'swap') !== (alt !== undefined)) fail('alt は swap にだけ、必ず')
    if (!vector(r, LIMITS.angle) || !vector(p, LIMITS.coordinate)) fail('仕掛けの位置か角度')
    // 動き先が無いと、触っても何も起きない
    if ((motion === 'spin' && !nonzero(r)) || ((motion === 'swing' || motion === 'open') && !nonzero(r) && !nonzero(p))) {
      fail('仕掛けの動き先')
    }
    alt?.forEach((id) => hidden.add(id))
  }
  return hidden
}

export function checkRecipe(data: unknown): asserts data is Recipe {
  if (!matches(RECIPE_SCHEMA, data)) fail('形式')
  const recipe = data as Recipe
  if (Math.abs(recipe.yaw ?? 0) > LIMITS.angle || Math.abs(recipe.pitch ?? 0) > LIMITS.pitch) fail('撮影角度')
  const { paint, groups, parts } = recipe
  if (
    !within(paint.length, LIMITS.paint) ||
    !within(parts.length, LIMITS.parts) ||
    !within(groups.length, LIMITS.groups)
  ) {
    fail('色・部品・組の数')
  }
  if (new TextEncoder().encode(JSON.stringify(recipe)).length > LIMITS.bytes) fail('大きさ')

  const colors = new Set<string>()
  for (const { id } of paint) {
    if (!isId(id) || colors.has(id)) fail('色')
    colors.add(id)
  }
  const byId = new Map<string, Group>()
  for (const group of groups) {
    copies(group)
    if (!isId(group.id) || byId.has(group.id)) fail('組')
    byId.set(group.id, group)
  }
  const hidden = checkActs(recipe, byId)

  const used = new Set<Group>()
  const reactions = new Set<string>()
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const corners: Corner[] = []
  let expanded = 0
  let solid = false
  for (const part of parts) {
    const group = part.g === undefined ? undefined : byId.get(part.g)
    if (!colors.has(part.c) || (part.g !== undefined && !group)) fail('色・組の参照')
    if (group) used.add(group)
    // alt の組は、休みの姿では隠れている
    const still = !hidden.has(part.g!)
    const own = copies(part)
    const shared = group ? copies(group) : 1
    expanded += own * shared
    if (expanded > LIMITS.expanded) fail('展開後の部品の数')
    for (const go of [part.go, group?.go]) if (go) reactions.add(go)
    if (part.k !== 'text' && part.role !== 'print' && still) solid = true

    const [center, half] = bounds(part)
    for (let i = 0; i < own; i++) {
      for (let j = 0; j < shared; j++) {
        for (let corner = 0; corner < 8; corner++) {
          const point = center.map((v, axis) => v + ((corner >> axis) & 1 ? 1 : -1) * half[axis])
          const placed = place(group ?? {}, place(part, point, i), j)
          corners.push({ point: placed, g: part.g, copy: j })
          if (!still) continue
          placed.forEach((v, axis) => {
            min[axis] = Math.min(min[axis], v)
            max[axis] = Math.max(max[axis], v)
          })
        }
      }
    }
  }

  if (recipe.stroke !== undefined && (recipe.touch !== 'press' || recipe.stroke <= 0 || recipe.stroke > LIMITS.stroke))
    fail('押し込み量')
  const pushes = reactions.has('push') || reactions.has('both')
  const lights = reactions.has('light') || reactions.has('both')
  if (
    used.size !== byId.size ||
    !solid ||
    (recipe.touch === 'press' && !pushes) ||
    (recipe.touch === 'flash' && !lights)
  ) {
    fail('未使用の組・本体か反応の不足')
  }
  // 回転の計算の誤差を見込む
  const tolerance = 0.001
  const size = Math.max(...max.map((v, axis) => v - min[axis]))
  if (
    size < LIMITS.size[0] ||
    size > LIMITS.size[1] + tolerance ||
    [...min, ...max].some((v) => Math.abs(v) > LIMITS.extent + tolerance)
  ) {
    fail('外接寸法')
  }
  checkReach(recipe.acts ?? [], byId, corners, [min, max])
}
