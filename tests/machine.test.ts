import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as T from 'three'
import { createApi } from '../src/lib/demo/api.ts'
import { SHAPES, type Shape } from '../src/lib/model.ts'
import { CAPSULE_PAINTS, MACHINE_PAINTS, randomLook } from '../src/recipe/looks.ts'
import { buildMachine } from '../src/recipe/machine.ts'

const seed = JSON.parse(readFileSync('src/lib/demo/demo-seed.json', 'utf8'))

/** 屋根の飾りを除いた立体 */
function parts(shape: Shape) {
  const look = { color: '#193fff', capsuleColor: '#ff80b8', shape }
  const model = buildMachine(look, seed.sets[0].items[0].recipe, true)
  /** 屋根の飾り。box には無い */
  const crown = model.live.crown?.[0]
  if (crown) crown.visible = false
  model.object.updateMatrixWorld(true)
  /** 撮る範囲を決める点 */
  const outline: string[] = []
  /** 天板より下に描く三角形 */
  const body: string[] = []
  model.object.traverseVisible((mesh) => {
    if (!(mesh instanceof T.Mesh) || mesh instanceof T.InstancedMesh) return
    const { position, tint } = mesh.geometry.attributes
    const points = Array.from({ length: position.count }, (_, i) =>
      new T.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld),
    )
    const written = points.map((point, i) => [...point.toArray(), tint.getX(i), tint.getY(i), tint.getZ(i)].join())
    outline.push(...points.map((point) => point.toArray().join()))
    const index = mesh.geometry.index!.array
    for (let i = 0; i < index.length; i += 3) {
      const corners = [index[i], index[i + 1], index[i + 2]]
      if (corners.every((corner) => points[corner].y < 151)) body.push(corners.map((c) => written[c]).join(';'))
    }
  })
  if (crown) crown.visible = true
  const top = crown && new T.Box3().setFromObject(crown, true).max.y
  return {
    top,
    same: {
      stage: [model.size, model.stage.reach.value, model.stage.center.value.toArray()],
      outline: outline.sort(),
      body: body.sort(),
      live: ['handle', 'ball', 'pile'].map((key) => model.live[key].map(({ position }) => position.toArray())),
    },
  }
}

test('どの形も、屋根より下の立体、置き方、撮る範囲が box と同じ', () => {
  const box = parts('box')
  assert.ok(box.same.body.length > 1000)
  for (const shape of SHAPES.slice(1)) {
    const other = parts(shape)
    assert.deepEqual(other.same, box.same, shape)
    // 屋根の飾りは、box の上端（160）から10まで
    assert.ok(other.top! > 160 && other.top! <= 170.01, `${shape} の上端 ${other.top}`)
  }
})

test('見本版は、端末に残ったセットに色と形を足し、候補に無い色のまま保存できる', async () => {
  const old = { id: 'kept', creator: 'me', name: '前の機械', color: '#31caff', status: 'draft', createdAt: '2027-01-01', items: [] }
  const stored = new Map([
    [
      'kurupon-demo',
      JSON.stringify({ anonymous: false, sets: [old], capsules: [], purchases: [], trades: [], makes: {}, payouts: {} }),
    ],
  ])
  globalThis.localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  } as Storage
  const app = createApi({} as Parameters<typeof createApi>[0])
  const kept = async () => (await app.listMachines()).find((machine) => machine.id === 'kept')!
  const { color, capsuleColor, shape } = await kept()
  assert.deepEqual([color, capsuleColor, shape], ['#31caff', '#31caff', 'box'])
  await app.saveSet('kept', { name: '名前だけ', color, capsuleColor, shape, items: [] })
  assert.equal((await kept()).name, '名前だけ')
  await assert.rejects(app.saveSet('kept', { name: 'x', color, capsuleColor, shape: 'star' as Shape, items: [] }))
})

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
