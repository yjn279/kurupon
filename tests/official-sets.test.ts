import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Item } from '../src/lib/model.ts'
import { buildToy } from '../src/recipe/model.ts'
import { checkRecipe } from '../server/recipe/check.ts'
import { sql } from './helpers.ts'

test('運営の35品の設計図は、確かめる関数を通り、立体になる', async () => {
  const items = await sql<{ recipe: string }>('SELECT recipe FROM items')
  assert.equal(items.length, 35)
  for (const item of items) {
    const recipe = JSON.parse(item.recipe) as Item['recipe']
    checkRecipe(recipe)
    // 影は文字を描かないので、ブラウザーの外でも組み立てられる
    buildToy(recipe, { silhouette: true }).dispose()
  }
})
