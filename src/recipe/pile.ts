// 機械の窓の中に積むカプセルの動き。位置は機械を組み立てる座標で、どのカプセルも同じ大きさの球とする

export const RADIUS = 9.1
const COUNT = 15
const STEP = 1 / 120
const GRAVITY = 1500
const FLOOR = 85.9
/** 左右の壁、奥の壁、手前の板の内側 */
const WALL = { x: 47.1, back: -26.5, front: 55.4 }
/** カプセルが入れない箱。見本を載せる台と、品とその正面。[左右の半分の幅, 上の面, 奥の面, 手前の面] */
const BOXES = [
  [30.5, 90.7, 4, 48],
  [27, Infinity, 2, Infinity],
]

export type Ball = {
  x: number
  y: number
  z: number
  /** 1刻み前の位置 */
  px: number
  py: number
  pz: number
  /** 床を抜けて落ちていく */
  gone: boolean
}

const ball = (x: number, y: number, z: number): Ball => ({ x, y, z, px: x, py: y, pz: z, gone: false })
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x))

/** 種から決まる、0 以上 1 未満の乱数 */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 1刻み進める。hit はいちばん強い当たりの速さ、moved はいちばん動いた長さ */
function step(balls: Ball[]) {
  let hit = 0
  for (const b of balls) {
    const vx = (b.x - b.px) * 0.98
    const vy = (b.y - b.py) * 0.98
    const vz = (b.z - b.pz) * 0.98
    b.px = b.x
    b.py = b.y
    b.pz = b.z
    b.x += vx
    b.y += vy - GRAVITY * STEP * STEP
    b.z += vz
  }
  const solid = balls.filter((b) => !b.gone)
  for (let turn = 0; turn < 4; turn++) {
    /** a を (dx, dy, dz) の向きに、重なりの分だけ離す */
    const apart = (a: Ball, dx: number, dy: number, dz: number, size: number, share: number) => {
      const distance = Math.hypot(dx, dy, dz)
      if (distance >= size || distance === 0) return 0
      const push = ((size - distance) / distance) * share
      a.x += dx * push
      a.y += dy * push
      a.z += dz * push
      if (turn === 0) hit = Math.max(hit, (size - distance) / STEP)
      return push
    }
    solid.forEach((a, i) => {
      for (const b of solid.slice(i + 1)) {
        const [dx, dy, dz] = [a.x - b.x, a.y - b.y, a.z - b.z]
        const push = apart(a, dx, dy, dz, RADIUS * 2, 0.5)
        b.x -= dx * push
        b.y -= dy * push
        b.z -= dz * push
      }
      for (const [half, top, back, front] of BOXES) {
        const dx = a.x - clamp(a.x, -half, half)
        apart(a, dx, a.y - Math.min(a.y, top), a.z - clamp(a.z, back, front), RADIUS, 1)
      }
      a.x = clamp(a.x, RADIUS - WALL.x, WALL.x - RADIUS)
      a.z = clamp(a.z, WALL.back + RADIUS, WALL.front - RADIUS)
      if (a.y < FLOOR + RADIUS) {
        a.y = FLOOR + RADIUS
        // 床との摩擦
        a.px += (a.x - a.px) * 0.03
        a.pz += (a.z - a.pz) * 0.03
      }
    })
  }
  let moved = 0
  for (const b of solid) moved = Math.max(moved, Math.hypot(b.x - b.px, b.y - b.py, b.z - b.pz))
  return { hit, moved }
}

/** 止まったものとして、勢いを捨てる */
function rest(balls: Ball[]) {
  for (const b of balls) [b.px, b.py, b.pz] = [b.x, b.y, b.z]
}

/** はじめの山。上から順に落として、落ち着くまで進める */
export const START: readonly Readonly<Ball>[] = (() => {
  const next = random(7)
  const balls: Ball[] = []
  for (let i = 0; i < COUNT; i++) {
    // 左の脇、奥、右の脇の順に落とす
    const side = (i % 3) - 1
    const x = side ? side * (34 + 10 * next()) : 56 * next() - 28
    const z = side ? 46 * next() - 8 : -18 + 8 * next()
    balls.push(ball(x, 125, z))
    for (let n = 0; n < 24; n++) step(balls)
  }
  for (let n = 0; n < 360; n++) step(balls)
  rest(balls)
  return balls
})()

export function createPile() {
  let next = random(1)
  const balls = START.map((b) => ({ ...b }))
  /** まだ進めていない時間、止まるまでに続けて静かだった刻みの数、まだ揺すっていない段の数 */
  let owed = 0
  let still = 0
  let stirred = 0
  let awake = false
  function wake() {
    awake = true
    still = 0
  }
  return {
    balls,
    /** 取っ手が units 段だけ進んだ分、底からかき回す。strength は揺すりの強さ。山が動いているかを返す */
    stir(units: number, strength = 1) {
      for (stirred += units; stirred >= 0.5; stirred -= 0.5) {
        for (const b of balls) {
          if (b.gone) continue
          // 奥では右へ、右の脇では手前へ、左の脇では奥へ流れる
          const [fx, fz] = b.z < 2 ? [1, 0] : [0, Math.sign(b.x)]
          const low = b.y < FLOOR + RADIUS * 2 ? 1 : 0.3
          b.px -= (fx * 24 + (next() - 0.5) * 90) * strength * STEP
          b.pz -= (fz * 24 + (next() - 0.5) * 90) * strength * STEP
          b.py -= next() * 150 * low * strength * STEP
        }
        wake()
      }
      return awake
    },
    /** 床にあるいちばん手前の1個が、下へ抜ける */
    drop() {
      const low = Math.min(...balls.map((b) => b.y))
      const floor = balls.filter((b) => b.y < low + RADIUS)
      const out = floor.reduce((a, b) => (b.z > a.z ? b : a))
      out.gone = true
      // 壁の無い所を落ちるので、横の勢いは残さず、真下へ落とす
      rest([out])
      wake()
    },
    /** elapsed 秒だけ進める。moving は、まだ動いているか */
    advance(elapsed: number) {
      let hit = 0
      for (owed += Math.min(elapsed, 0.05); awake && owed >= STEP; owed -= STEP) {
        // 窓より十分下まで落ちた玉は、そこで止める
        const state = step(balls.filter((b) => !b.gone || b.y > FLOOR - RADIUS * 3))
        hit = Math.max(hit, state.hit)
        still = state.moved < 0.06 ? still + 1 : 0
        if (still > 20) {
          rest(balls)
          awake = false
        }
      }
      return { moving: awake, hit }
    },
    reset() {
      balls.forEach((b, i) => Object.assign(b, START[i]))
      next = random(1)
      owed = still = stirred = 0
      awake = false
    },
  }
}

/** 床を抜けて、窓から見えなくなった */
export const sunk = (b: Ball) => b.gone && b.y < FLOOR - RADIUS * 2
