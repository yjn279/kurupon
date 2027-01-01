// 端末を振った時の規則。重力と、重力を含む加速度の並びを、動きの大きさ（m）と速さ（Hz）から作って渡す
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shaker, type Gravity } from '../src/recipe/tilt.ts'

const G = 9.81
const UPRIGHT = { x: 0, y: -G, z: 0 }
/** 読み取りの間（秒） */
const STEP = 0.03

/** 幅 ±size の往復を、1秒に hz 回する時の加速度 */
const swung = (size: number, hz: number, t: number, phase: number) =>
  size * (2 * Math.PI * hz) ** 2 * Math.sin(2 * Math.PI * hz * t + phase)

/** seconds の動きで、振ったとみなした回数。読み取りの間と動きのずれを、いろいろに変えて、全部同じになることを見る */
function shakes(seconds: number, motion: (t: number, phase: number) => [gravity: Gravity, moved: Gravity]) {
  const counts = [0, 1, 2, 3, 4, 5].map((i) => {
    const shaken = shaker()
    let count = 0
    for (let t = 0; t < seconds; t += STEP) {
      const [gravity, moved] = motion(t, (i * Math.PI) / 3)
      const acceleration = { x: gravity.x + moved.x, y: gravity.y + moved.y, z: gravity.z + moved.z }
      if (shaken(gravity, acceleration, t * 1000)) count++
    }
    return count
  })
  return { least: Math.min(...counts), most: Math.max(...counts) }
}

test('端末を回さず、左右に平行に振ると反応し、振り続けても間をあける', () => {
  const { least, most } = shakes(2, (t, phase) => [UPRIGHT, { x: swung(0.04, 3.5, t, phase), y: 0, z: 0 }])
  assert.ok(least >= 2 && most <= 3, `${least}〜${most}`)
})

test('手首で回して振ると反応する', () => {
  /** 手首から端末まで（m）と、回す角度（ラジアン） */
  const arm = 0.12
  const turn = (25 * Math.PI) / 180
  const { least } = shakes(1, (t, phase) => {
    const angle = turn * Math.sin(2 * Math.PI * 3 * t + phase)
    return [
      { x: G * Math.sin(angle), y: -G * Math.cos(angle), z: 0 },
      { x: -swung(arm * turn, 3, t, phase), y: 0, z: 0 },
    ]
  })
  assert.ok(least >= 1)
})

test('歩く揺れには反応しない', () => {
  const { most } = shakes(5, (t, phase) => [
    UPRIGHT,
    { x: swung(0.04, 1, t, phase), y: swung(0.03, 2, t, phase), z: swung(0.02, 2, t, phase) },
  ])
  assert.equal(most, 0)
})

test('寝かせて机に置く動きには反応しない', () => {
  const { most } = shakes(1.5, (t, phase) => {
    const angle = (Math.min(1, t) * Math.PI) / 2
    const landing = t >= 1 && t < 1.1
    return [
      { x: 0, y: -G * Math.cos(angle), z: -G * Math.sin(angle) },
      { x: swung(0.03, 1, t, phase) + (landing ? 4 * Math.sin(phase + t * 200) : 0), y: 0, z: landing ? 30 : 0 },
    ]
  })
  assert.equal(most, 0)
})

test('横へ勢いよく1回動かして止めるだけでは反応しない', () => {
  // 0.25m を 0.3秒で動かす。前半で速め、後半で止める
  const { most } = shakes(1, (t) => [
    UPRIGHT,
    { x: t < 0.2 || t >= 0.5 ? 0 : t < 0.35 ? 11 : -11, y: 0, z: 0 },
  ])
  assert.equal(most, 0)
})

test('机にぶつけた時の、細かい響きには反応しない', () => {
  const { most } = shakes(0.6, (t) => [UPRIGHT, { x: Math.round(t / STEP) % 2 ? 15 : -15, y: 0, z: 0 }])
  assert.equal(most, 0)
})

test('値が届く前の読み取りは数えない', () => {
  const shaken = shaker()
  const none = { x: 0, y: 0, z: 0 }
  for (let i = 0; i < 6; i++) {
    const x = i % 2 ? 20 : -20
    assert.equal(shaken(none, { x, y: -G, z: 0 }, i * 100), false)
  }
})
