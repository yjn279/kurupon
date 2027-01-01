import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import type { Item } from '../../src/lib/model.ts'
import { buildToy } from '../../src/recipe/model.ts'
import { checkRecipe } from '../../supabase/functions/_shared/recipe/check.ts'
import { sql } from './helpers.ts'

type Machine = { name: string; creator_id: string | null; status: string; items: { secret: boolean; recipe: Item['recipe'] }[] }
let ours: Machine[]
let items: Machine['items']

// ファイルの先頭で失敗すると後片付けが走らず workerd が残るので、読み出しは before で行う
before(async () => {
  const sets = await sql<{ id: string; name: string; creator_id: string | null; status: string }>(
    'SELECT id, name, creator_id, status FROM sets ORDER BY created_at DESC, id',
  )
  ours = await Promise.all(
    sets.map(async (set) => {
      const rows = await sql<{ secret: number; recipe: string }>(
        'SELECT secret, recipe FROM items WHERE set_id = ? ORDER BY secret, position',
        set.id,
      )
      return {
        ...set,
        items: rows.map((row) => ({ secret: Boolean(row.secret), recipe: JSON.parse(row.recipe) as Item['recipe'] })),
      }
    }),
  )
  items = ours.flatMap((machine) => machine.items)
})

test('運営の機械が5台、決まった順に並ぶ', () => {
  assert.deepEqual(
    ours.map(({ name }) => name),
    ['いろいろなカエル', 'ちいさな食品サンプル', '押したくなるボタン', 'なつかしの遊び', 'コップのお客さん'],
  )
  for (const { creator_id, status, items } of ours) {
    assert.equal(creator_id, null)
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
    assert.ok(recipe.stroke && recipe.stroke >= 1.6)
    assert.ok(push.length > 0)
    assert.ok(toy.glow.value > 0)
    for (const [i, key] of push.entries()) {
      assert.ok(Math.abs(rest[i].distanceTo(key.position) - recipe.stroke) < 1e-6)
    }
    toy.dispose()
  }
})

test('仕掛けに触ると姿が変わり、終わると元に戻る', () => {
  for (const { recipe } of items) {
    const toy = buildToy(recipe, { silhouette: true })
    const state = () => {
      toy.object.updateMatrixWorld(true)
      const places: [boolean, number[]][] = []
      toy.object.traverse(({ visible, matrixWorld }) => places.push([visible, matrixWorld.toArray()]))
      return { places, glow: toy.glow.value }
    }
    const moves = recipe.acts?.map((_, act) => (value: number) => toy.move(act, value)) ?? [
      (value: number) => toy.react(value),
    ]
    // 一度動かして戻した姿を休みにする。0 の符号をそろえる
    for (const move of moves) move(0)
    const still = state()
    for (const move of moves) {
      move(0.5)
      assert.notDeepEqual(state(), still)
      move(0)
      assert.deepEqual(state(), still)
    }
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
