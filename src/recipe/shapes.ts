// 部品の形。寸法から面を作り、部品の奥に埋もれた点を見分ける
import * as T from 'three'
import type { Part } from '../../supabase/functions/_shared/recipe/format.ts'

export type Point2 = [number, number]
export type Point3 = [number, number, number]

const RADIAN = Math.PI / 180
/** 面の向きがこれより大きく変わる所（度）は、なめらかにせず角として残す */
const CREASE = 38

const chunks = <Point extends number[]>(values: number[], size: Point['length']) =>
  Array.from({ length: values.length / size }, (_, i) => values.slice(i * size, i * size + size) as Point)

function toGeometry(position: number[], normal: number[], index: number[]) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  return geometry.setIndex(index)
}

// 円を何角形で描くか。どの大きさでも輪郭のずれが同じほど小さくなる数にする。
// 段階に丸めるので、重ねて塗り分ける2つの玉は同じ刻みになり、境目が波打たない
const LEVELS = [8, 10, 12, 16, 20, 28, 40, 56, 72, 80]
function steps(radius: number, fineness = 11) {
  const wanted = fineness * Math.sqrt(radius)
  const gap = (level: number) => Math.abs(Math.log(level / wanted))
  return LEVELS.reduce((best, level) => (gap(level) < gap(best) ? level : best))
}

/** 面の広さで重みをつけて法線を決める */
function crisp(source: T.BufferGeometry) {
  const geometry = source.index ? source.toNonIndexed() : source
  const position = geometry.attributes.position.array
  const corners = position.length / 3
  // 三角形ごとに、広さの重みがついた向きと、長さ1の向き
  const weighted: T.Vector3[] = []
  const facing: T.Vector3[] = []
  const keys: string[] = []
  const around = new Map<string, Set<number>>()
  const at = (corner: number) => new T.Vector3().fromArray(position, corner * 3)
  for (let face = 0; face < corners / 3; face++) {
    const origin = at(face * 3)
    const cross = at(face * 3 + 1).sub(origin).cross(at(face * 3 + 2).sub(origin))
    weighted.push(cross)
    facing.push(cross.clone().normalize())
    for (let corner = face * 3; corner < face * 3 + 3; corner++) {
      const key = [0, 1, 2].map((axis) => Math.round(position[corner * 3 + axis] * 200)).join()
      keys.push(key)
      if (!around.has(key)) around.set(key, new Set())
      around.get(key)!.add(face)
    }
  }
  // 位置も法線も同じ頂点は1つにまとめる
  const limit = Math.cos(CREASE * RADIAN)
  const seen = new Map<string, number>()
  const positions: number[] = []
  const normals: number[] = []
  const index: number[] = []
  for (let corner = 0; corner < corners; corner++) {
    const face = facing[Math.floor(corner / 3)]
    const normal = new T.Vector3()
    for (const other of around.get(keys[corner])!) if (face.dot(facing[other]) > limit) normal.add(weighted[other])
    normal.normalize()
    const key = `${keys[corner]}/${normal.toArray().map((v) => Math.round(v * 100))}`
    if (!seen.has(key)) {
      seen.set(key, positions.length / 3)
      positions.push(...at(corner).toArray())
      normals.push(...normal.toArray())
    }
    index.push(seen.get(key)!)
  }
  return toGeometry(positions, normals, index)
}

/** 半径と高さの組を下から並べた輪郭を、Y軸の周りに回す */
export const spin = (profile: Point2[], segments = steps(Math.max(...profile.map(([radius]) => radius)))) =>
  crisp(
    new T.LatheGeometry(
      profile.map((point) => new T.Vector2(...point)),
      segments,
    ),
  )

/** 輪郭に厚みと丸い縁をつける。面の向きは輪郭の向きから決める */
export function extrude(outline: Point2[], depth: number, bevel: number) {
  const line = outline
    .map((point) => new T.Vector2(...point))
    .filter((point, i, all) => point.distanceTo(all.at(i - 1)!) > 1e-4)
  if (T.ShapeUtils.area(line) < 0) line.reverse()
  const count = line.length
  const inner = Math.max(0, depth / 2 - bevel)
  const cuts = bevel ? (bevel > 1 ? 3 : 2) : 0
  const walls = line.map((point, i) => line[(i + 1) % count].clone().sub(point))
  const sides = walls.map((wall) => new T.Vector2(wall.y, -wall.x).normalize())
  const positions: number[] = []
  const normals: number[] = []
  const index: number[] = []
  function put(point: T.Vector2, z: number, ...normal: Point3) {
    positions.push(point.x, point.y, z)
    normals.push(...normal)
    return positions.length / 3 - 1
  }
  // 縁の丸みにそった段。裏の端から表の端へ
  const rows: { out: number; z: number; flat: number; up: number }[] = []
  for (const side of [-1, 1]) {
    for (let i = 0; i <= cuts; i++) {
      const angle = cuts ? (((side < 0 ? cuts - i : i) / cuts) * Math.PI) / 2 : 0
      rows.push({
        out: bevel * Math.cos(angle),
        z: side * (inner + bevel * Math.sin(angle)),
        flat: Math.cos(angle),
        up: side * Math.sin(angle),
      })
    }
  }
  const columns = line.map((point, i) => {
    const before = (i + count - 1) % count
    const a = sides[before]
    const b = sides[i]
    const out = a
      .clone()
      .add(b)
      .divideScalar(Math.max(0.5, 1 + a.dot(b)))
    if (out.length() > Math.SQRT2) out.setLength(Math.SQRT2)
    const column = (normal: T.Vector2) =>
      rows.map((row) =>
        put(point.clone().addScaledVector(out, row.out), row.z, normal.x * row.flat, normal.y * row.flat, row.up),
      )
    if (a.dot(b) < Math.cos(CREASE * RADIAN)) return [column(a), column(b)]
    const shared = column(
      a.clone().multiplyScalar(walls[before].length()).addScaledVector(b, walls[i].length()).normalize(),
    )
    return [shared, shared]
  })
  for (let i = 0; i < count; i++) {
    const a = columns[i][1]
    const b = columns[(i + 1) % count][0]
    for (let j = 1; j < rows.length; j++) index.push(a[j - 1], b[j - 1], a[j], b[j - 1], b[j], a[j])
  }
  const faces = T.ShapeUtils.triangulateShape(line, [])
  for (const side of [-1, 1]) {
    const base = positions.length / 3
    for (const point of line) put(point, (side * depth) / 2, 0, 0, side)
    for (const [a, b, c] of faces) index.push(base + a, base + (side > 0 ? b : c), base + (side > 0 ? c : b))
  }
  return toGeometry(positions, normals, index)
}

/** 角の丸い板。radius は正面の角、bevel は縁の丸み */
export function plate(width: number, height: number, depth: number, radius: number, bevel: number) {
  const x = width / 2 - bevel
  const y = height / 2 - bevel
  const turn = Math.max(0, radius - bevel)
  const cuts = turn ? Math.max(3, Math.round(steps(radius) / 4)) : 0
  const outline: Point2[] = []
  for (let corner = 0; corner < 4; corner++) {
    for (let i = 0; i <= cuts; i++) {
      const angle = ((corner + (cuts && i / cuts)) * Math.PI) / 2
      outline.push([
        (corner === 0 || corner === 3 ? 1 : -1) * (x - turn) + turn * Math.cos(angle),
        (corner < 2 ? 1 : -1) * (y - turn) + turn * Math.sin(angle),
      ])
    }
  }
  return extrude(outline, depth, bevel)
}

/** Y軸に立つ円柱か、上下で太さの違う円柱 */
export function drum(lower: number, upper: number, height: number, bevel = 0) {
  const profile: Point2[] = [[0, -height / 2]]
  for (const end of [0, 1]) {
    for (let i = 0; i <= (bevel ? 3 : 0); i++) {
      const angle = ((end - 1 + i / 3) * Math.PI) / 2
      profile.push([
        (end ? upper : lower) - bevel + bevel * Math.cos(angle),
        (2 * end - 1) * (height / 2 - bevel) + bevel * Math.sin(angle),
      ])
    }
  }
  profile.push([0, height / 2])
  return spin(profile)
}

// 玉どうしが浅く交わる所は塗り分け線になり、目や口の印刷は輪郭がそのまま見えるので、細かく刻む
function ball([width, height, depth, round = 1]: number[], print: boolean) {
  const [, middle, long] = [width, height, depth].sort((a, b) => a - b)
  const segments = steps(Math.sqrt(middle * long) / 2, print || middle > 12 ? 15 : 9.5)
  const geometry = new T.SphereGeometry(1, segments, segments / 2)
  const { position, normal } = geometry.attributes
  const power = (value: number, exponent: number) => Math.sign(value) * Math.abs(value) ** exponent
  const direction = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
    position.setXYZ(i, (power(x, round) * width) / 2, (power(y, round) * height) / 2, (power(z, round) * depth) / 2)
    direction.set(power(x, 2 - round) / width, power(y, 2 - round) / height, power(z, 2 - round) / depth).normalize()
    normal.setXYZ(i, direction.x, direction.y, direction.z)
  }
  return geometry
}

/** 端の丸い管。曲がりのきつい所ほど細かく刻む */
export function tube(radius: number, points: Point3[], divisions = 24) {
  const curve = new T.CatmullRomCurve3(points.map((point) => new T.Vector3(...point)))
  const last = divisions * (points.length - 1)
  const way = Array.from({ length: last + 1 }, (_, i) => curve.getPoint(i / last))
  const aim = way.map((_, i) =>
    way[Math.min(last, i + 1)]
      .clone()
      .sub(way[Math.max(0, i - 1)])
      .normalize(),
  )
  const round = Math.max(10, steps(radius, 10))
  const side = Math.abs(aim[0].y) < 0.9 ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0)
  const up = new T.Vector3()
  const positions: number[] = []
  const normals: number[] = []
  const index: number[] = []
  function ring(center: T.Vector3, along: T.Vector3, size: number, lean: number) {
    side.addScaledVector(along, -side.dot(along)).normalize()
    up.crossVectors(along, side)
    const base = positions.length / 3
    for (let i = 0; i < round; i++) {
      const angle = (2 * Math.PI * i) / round
      const out = side.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle))
      positions.push(...out.clone().multiplyScalar(size).add(center).toArray())
      normals.push(
        ...out
          .multiplyScalar(Math.sqrt(1 - lean * lean))
          .addScaledVector(along, lean)
          .toArray(),
      )
    }
    if (!base) return
    for (let i = 0; i < round; i++) {
      const next = (i + 1) % round
      index.push(base + i - round, base + next - round, base + i, base + next - round, base + next, base + i)
    }
  }
  const cuts = Math.round(round / 4)
  function tip(i: number, end: number) {
    const lean = (end ? 1 : -1) * Math.sin((i * Math.PI) / 2 / cuts)
    ring(way[end].clone().addScaledVector(aim[end], lean * radius), aim[end], radius * Math.sqrt(1 - lean * lean), lean)
  }
  for (let i = cuts; i >= 0; i--) tip(i, 0)
  let previous = 0
  for (let i = 1; i < last; i++) {
    const bend = aim[previous].angleTo(aim[i + 1])
    if (bend * (way[previous].distanceTo(way[i + 1]) + bend * radius) > 0.4 || bend > 0.24) {
      ring(way[i], aim[i], radius, 0)
      previous = i
    }
  }
  for (let i = 0; i <= cuts; i++) tip(i, last)
  return toGeometry(positions, normals, index)
}

/** 点を結ぶ線のうち、曲がりのゆるい所（40度未満）は曲線でつなぎ、急な所は角のまま残す */
function flow(points: Point2[], closed = false) {
  const count = points.length
  return points.flatMap((point, i): Point2[] => {
    if (!closed && (i === 0 || i === count - 1)) return [point]
    const [a, b] = [points[(i + count - 1) % count], points[(i + 1) % count]]
    const from = [point[0] - a[0], point[1] - a[1]]
    const to = [b[0] - point[0], b[1] - point[1]]
    const bend =
      Math.abs(Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1])) / RADIAN
    if (bend < 4 || bend >= 40) return [point]
    const cuts = Math.ceil(bend / 10)
    return Array.from({ length: cuts + 1 }, (_, j) => {
      const t = j / cuts
      const blend = (axis: 0 | 1) =>
        (1 - t) ** 2 * (point[axis] - from[axis] * 0.4) +
        2 * t * (1 - t) * point[axis] +
        t * t * (point[axis] + to[axis] * 0.4)
      return [blend(0), blend(1)]
    })
  })
}

/** 文字のほかの部品の形 */
export function solid({ k, d, role }: Part): T.BufferGeometry {
  const [x, y, z, t, f] = d
  if (k === 'box') return plate(x, y, z, t, f)
  if (k === 'ball') return ball(d, role === 'print')
  if (k === 'pill') return new T.CapsuleGeometry(x / 2, y - x, steps(x / 2) / 4, steps(x / 2))
  if (k === 'cone') return drum(x, y, z, t)
  if (k === 'hoop') {
    const arc = z ?? 360
    return new T.TorusGeometry(x, y, steps(y), Math.ceil((steps(x) * arc) / 360), arc * RADIAN).rotateX(-Math.PI / 2)
  }
  if (k === 'turn') return spin(flow(chunks<Point2>(d, 2)))
  if (k === 'tube') return tube(x, chunks<Point3>(d.slice(1), 3))
  return extrude(flow(chunks<Point2>(d.slice(2), 2), true), x, y)
}

export type Inside = (x: number, y: number, z: number) => boolean

const DEEP = 0.25
/** 部品の内側に DEEP より深く入っている点かを答える関数。外と内を分けられない形には無い */
export function inside({ k, d }: Part): Inside | undefined {
  const [w, h, t] = d
  if (k === 'ball') {
    const exponent = 2 / (d[3] ?? 1)
    const [a, b, c] = [w, h, t].map((size) => size / 2 - DEEP)
    if (Math.min(a, b, c) <= 0) return
    return (x, y, z) => (Math.abs(x) / a) ** exponent + (Math.abs(y) / b) ** exponent + (Math.abs(z) / c) ** exponent < 1
  }
  if (k === 'box') {
    const [, , , radius, bevel] = d
    return (x, y, z) => {
      const depth = t / 2 - Math.abs(z)
      const u = Math.max(0, Math.abs(x) - w / 2 + radius)
      const v = Math.max(0, Math.abs(y) - h / 2 + radius)
      const margin = depth > bevel + DEEP ? DEEP : bevel + DEEP
      return depth > DEEP && Math.abs(x) < w / 2 && Math.abs(y) < h / 2 && Math.hypot(u, v) < radius - margin
    }
  }
  if (k === 'pill') return (x, y, z) => Math.hypot(x, Math.max(0, Math.abs(y) - h / 2 + w / 2), z) < w / 2 - DEEP
  if (k !== 'cone' && k !== 'turn') return
  const bevel = d[3]
  const line: Point2[] =
    k === 'cone'
      ? [
          [0, -t / 2],
          [w - bevel, -t / 2],
          [w, bevel - t / 2],
          [h, t / 2 - bevel],
          [h - bevel, t / 2],
          [0, t / 2],
        ]
      : chunks<Point2>(d, 2)
  if (line[0][0] || line.at(-1)![0]) return
  return (x, y, z) => {
    const radius = Math.hypot(x, z)
    let odd = false
    for (let i = 1; i < line.length; i++) {
      const [a, b] = line[i - 1]
      const [u, v] = line[i]
      if (b > y !== v > y && radius < a + ((y - b) * (u - a)) / (v - b)) odd = !odd
      const length = (u - a) ** 2 + (v - b) ** 2
      const near = length ? Math.max(0, Math.min(1, ((radius - a) * (u - a) + (y - b) * (v - b)) / length)) : 0
      if (Math.hypot(radius - a - near * (u - a), y - b - near * (v - b)) < DEEP) return false
    }
    return odd
  }
}
