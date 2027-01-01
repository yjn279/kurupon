import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEVEL, leanOf, swayed, tiltFrom, tilted } from '../src/recipe/tilt.ts'

/** 立てて持った姿から、右へ roll 度、上の端を奥へ back 度倒した時の重力 */
function gravity(roll: number, back = 0) {
  const [r, b] = [roll, back].map((degrees) => (degrees * Math.PI) / 180)
  return { x: 9.81 * Math.sin(r), y: -9.81 * Math.cos(r) * Math.cos(b), z: -9.81 * Math.cos(r) * Math.sin(b) }
}
const rest = { yaw: 0, pitch: 0, sway: 0 }

test('持ち始めの持ち方と、わずかな手ぶれは、休みの姿', () => {
  for (const start of [gravity(0), gravity(10, 40), gravity(0, 90)]) {
    assert.deepEqual(tiltFrom(start, start), LEVEL)
    assert.deepEqual(leanOf(tiltFrom(start, start)), rest)
  }
  assert.deepEqual(tiltFrom(gravity(0.5, 30.5), gravity(0, 30)), LEVEL)
})

test('左右と前後の傾きは、持ち始めからの向きで決まる', () => {
  const start = gravity(0, 30)
  const right = tiltFrom(gravity(10, 30), start)
  assert.ok(right.x > 0 && right.y === 0)
  const back = tiltFrom(gravity(0, 40), start)
  assert.ok(back.y < 0 && back.x === 0)
})

test('品の向きと揺れには、上限がある', () => {
  for (let roll = -90; roll <= 90; roll += 15) {
    for (let back = -180; back <= 180; back += 15) {
      const tilt = tiltFrom(gravity(roll, back), gravity(0, 30))
      const { yaw, pitch, sway } = leanOf(tilt)
      assert.ok(Math.abs(tilt.x) <= 1 && Math.abs(tilt.y) <= 1)
      assert.ok(Math.abs(yaw) <= 8 && Math.abs(pitch) <= 8 && Math.abs(sway) <= 0.4)
    }
  }
})

test('揺れる部分は傾きの分だけずれ、描く範囲を超えず、傾き0では元の値', () => {
  assert.equal(swayed(0, 0), 0)
  assert.equal(swayed(0, 0.2), 0.2)
  assert.equal(swayed(1, 0.4), 1)
  assert.equal(swayed(-0.4, -0.4), -0.4)
  for (const value of [-0.4, 0, 0.7, 1]) assert.equal(swayed(value, 0), value)
})

test('目に見える変化と、持ち始めへ戻った時だけを伝える', () => {
  assert.equal(tilted(LEVEL, LEVEL), false)
  assert.equal(tilted({ x: 0.5, y: 0 }, { x: 0.51, y: 0 }), false)
  assert.equal(tilted({ x: 0.5, y: 0 }, { x: 0.55, y: 0 }), true)
  assert.equal(tilted({ x: 0.02, y: 0 }, LEVEL), true)
})
