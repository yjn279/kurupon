// 運営の35品の仕掛けと、同じ設計図を持つ2か所。サーバーを使わない
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DESIGNS } from '../scripts/store.ts'
import { checkRecipe } from '../supabase/functions/_shared/recipe/check.ts'
import type { Recipe } from '../supabase/functions/_shared/recipe/format.ts'

type Item = { id: string; name: string; secret: boolean; recipe: Recipe }
const seed: { sets: { items: Item[] }[]; designs: { recipe: Recipe }[] } = JSON.parse(
  readFileSync('src/lib/demo/demo-seed.json', 'utf8'),
)
// 見本データの先頭の5台が運営の機械
const items = seed.sets.slice(0, 5).flatMap((set) => set.items)

/** 品ごとの仕掛け。press は、部品の go で押し込むボタン */
const TOYS: Record<string, string> = {
  はっぱ傘: 'swing',
  流されるまま: 'swing',
  ひとり合唱団: 'swing',
  むすっと砂ガエル: 'squish',
  木のぼり中: 'swing',
  '雨、まだ？': 'swing',
  おうさまの休日: 'open',
  喫茶店の固めプリン: 'squish',
  追いケチャップ: 'swap swing',
  あふれソーダ: 'swing',
  寝ぼすけトースト: 'open',
  なると増し: 'spin swap',
  しっぽまで: 'open',
  お子さま特急: 'swing',
  '次、とまります': 'press',
  非常停止: 'press',
  とりあえず上: 'press',
  おかわりベル: 'press',
  横断中: 'press',
  あと５分: 'press',
  定時退社: 'press',
  ふーふー禁止: 'swing',
  ふりだし大渋滞: 'spin',
  びっくり疲れ: 'swing',
  穴だらけ迷路: 'swing',
  救助待ちの凧: 'swing',
  まだ落ちてません: 'swing',
  校長室ピンボール: 'swing',
  ぶら下がり当番: 'swing',
  湯加減どうです: 'swing',
  ただいま乾燥中: 'open',
  一本釣りのサギ: 'swing',
  よじ登るタコ: 'squish',
  飛び込み寸前: 'swing',
  角砂糖工事中: 'swing',
}

test('運営の35品は、どれにも仕掛けが1〜2か所ある', () => {
  assert.equal(items.length, 35)
  assert.deepEqual(
    Object.fromEntries(
      items.map(({ name, recipe }) => [name, recipe.acts?.map((act) => act.do).join(' ') ?? recipe.touch]),
    ),
    TOYS,
  )
  for (const { name, recipe } of items) {
    checkRecipe(recipe)
    // 全体が揺れるだけの物は仕掛けにしない
    for (const act of recipe.acts ?? []) assert.ok(act.g || act.alt || act.do === 'squish', name)
    if (recipe.touch) assert.ok([...recipe.parts, ...recipe.groups].some(({ go }) => go === 'push'), name)
  }
})

test('運営の品の名前と設計図は、移行のファイルと見本データで同じ', () => {
  const sql = readFileSync('supabase/migrations/20261229000004_official_sets.sql', 'utf8')
  const rows = sql.matchAll(/^ {2}\('([\w-]+)', '[\w-]+', \d+, '(.+?)', (true|false), '(\{.+\})'\)[,;]$/gm)
  assert.deepEqual(
    Object.fromEntries(
      Array.from(rows, ([, id, name, secret, recipe]) => [
        id,
        { name, secret: secret === 'true', recipe: JSON.parse(recipe.replaceAll("''", "'")) },
      ]),
    ),
    Object.fromEntries(items.map(({ id, name, secret, recipe }) => [id, { name, secret, recipe }])),
  )
})

test('言葉から作る品の元になる4つの設計は、代役と見本データで同じ', () => {
  assert.deepEqual(
    seed.designs.map(({ recipe }) => recipe),
    DESIGNS.map(({ recipe }) => recipe),
  )
})
