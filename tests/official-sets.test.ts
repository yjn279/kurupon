import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3 } from 'three'
import type { Item, Machine } from '../src/lib/model.ts'
import { buildToy } from '../src/recipe/model.ts'
import { checkRecipe } from '../supabase/functions/_shared/recipe/check.ts'
import { anonymousUser, call } from './helpers.ts'

const machines = await call<Machine[]>(await anonymousUser(), 'list_machines')
// 運営の番号は固定。試験が並べた機械と区別する
const ours = machines.filter(({ id }) => id.startsWith('00000000-'))
const items = ours.flatMap((machine) => machine.items)

test('運営の機械が5台、決まった順に並ぶ', () => {
  assert.deepEqual(
    ours.map(({ name }) => name),
    ['いろいろなカエル', 'ちいさな食品サンプル', '押したくなるボタン', 'なつかしの遊び', 'コップのお客さん'],
  )
  for (const { official, status, items } of ours) {
    assert.equal(official, true)
    assert.equal(status, 'live')
    assert.equal(items.filter(({ secret }) => !secret).length, 6)
    assert.equal(items.filter(({ secret }) => secret).length, 1)
  }
})

test('35品の設計図は、確かめる関数を通り、立体になる', () => {
  assert.equal(items.length, 35)
  for (const { recipe } of items) {
    checkRecipe(recipe)
    // 影は文字を描かないので、ブラウザーの外でも組み立てられる
    buildToy(recipe, { silhouette: true }).dispose()
  }
})

test('「押したくなるボタン」の7品は、押すと反応する', () => {
  const buttons = ours.find(({ name }) => name === '押したくなるボタン')!.items
  for (const { recipe } of buttons) {
    assert.equal(recipe.touch, 'press')
    const toy = buildToy(recipe, { silhouette: true })
    const push = toy.live.push
    const frame = toy.object.children.filter((part) => !push.some((key) => key === part))
    assert.ok(frame.length > 0)
    toy.object.updateMatrixWorld(true)
    const still = frame.map((part) => part.matrix.clone())
    const rest = push.map((key) => key.position.clone())
    toy.react(0.5)
    toy.object.updateMatrixWorld(true)
    assert.deepEqual(frame.map((part) => part.matrix), still)
    assert.ok(recipe.stroke && recipe.stroke >= 10)
    for (const [i, key] of push.entries()) {
      assert.ok(Math.abs(rest[i].distanceTo(key.position) - recipe.stroke) < 1e-6)
    }
    toy.dispose()
  }
})

test('流されるままは水面を床に残して浮き輪が傾く', () => {
  const { recipe } = items.find(({ name }) => name === '流されるまま')!
  assert.equal(recipe.touch, 'rock')
  const toy = buildToy(recipe, { silhouette: true })
  const [water] = toy.live.fixed
  const ring = toy.object.children.find((part) => part !== water)!
  toy.object.updateMatrixWorld(true)
  const still = water.matrixWorld.clone()
  for (const progress of [0.28, 0.56]) {
    toy.react(progress)
    toy.object.updateMatrixWorld(true)
    assert.deepEqual(water.matrixWorld, still)
    assert.ok(Math.abs(new Box3().setFromObject(water, true).min.y) < 1e-4)
    assert.ok(Math.abs(ring.rotation.z) > 0.1)
  }
  toy.react(1)
  assert.equal(Math.abs(ring.rotation.z), 0)
  toy.dispose()
})

test('触ると姿が変わり、終わると元に戻る', () => {
  const state = (toy: ReturnType<typeof buildToy>, progress: number) => {
    toy.react(progress)
    toy.object.updateMatrixWorld(true)
    const places: number[][] = []
    toy.object.traverse(({ matrixWorld }) => places.push(matrixWorld.toArray()))
    return { places, glow: toy.glow.value }
  }
  for (const { recipe } of items) {
    const toy = buildToy(recipe, { silhouette: true })
    const still = state(toy, 0)
    assert.notDeepEqual(state(toy, 0.5), still)
    assert.deepEqual(state(toy, 1), still)
    toy.dispose()
  }
})

test('決まりに合わない設計図は、描かずにエラーになる', () => {
  const { recipe } = items[0]
  const wrong: Item['recipe'][] = [
    { ...recipe, parts: [] },
    { ...recipe, parts: [{ ...recipe.parts[0], c: 'missing' }] },
    { ...recipe, v: 2 as 3 },
  ]
  for (const change of wrong) assert.throws(() => buildToy(change), /設計図/)
})
