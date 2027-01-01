import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SHAPES } from '../src/lib/model.ts'
import { CAPSULE_PAINTS, MACHINE_PAINTS, randomLook } from '../src/recipe/looks.ts'

test('始める時の見た目は候補だけから出て、どれも出て、カプセルは機械と違う色になる', () => {
  // 3回引く乱数を、どの候補にも当たる刻みで総当たりする
  const steps = [...Array.from({ length: 140 }, (_, i) => i / 140), 1 - Number.EPSILON]
  const seen = { color: new Set<string>(), capsuleColor: new Set<string>(), shape: new Set<string>() }
  for (const a of steps) {
    for (const b of steps) {
      const rolls = [a, b, a]
      const { color, capsuleColor, shape } = randomLook(() => rolls.shift()!)
      assert.notEqual(capsuleColor, color)
      seen.color.add(color)
      seen.capsuleColor.add(capsuleColor)
      seen.shape.add(shape)
    }
  }
  const paints = (list: readonly (readonly [string, string])[]) => list.map(([paint]) => paint).sort()
  assert.deepEqual([...seen.color].sort(), paints(MACHINE_PAINTS))
  assert.deepEqual([...seen.capsuleColor].sort(), paints(CAPSULE_PAINTS))
  assert.deepEqual([...seen.shape].sort(), [...SHAPES].sort())
})
