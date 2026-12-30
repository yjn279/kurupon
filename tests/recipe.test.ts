import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkRecipe } from '../supabase/functions/_shared/recipe/check.ts'
import { FINISHES, type Group, type Part, type Recipe } from '../supabase/functions/_shared/recipe/format.ts'
import { ANSWER_SCHEMA, instructions } from '../supabase/functions/_shared/recipe/request.ts'

const guide = readFileSync('supabase/functions/_shared/recipe/recipe.md', 'utf8')

const BASE: Recipe = {
  v: 3,
  touch: 'hop',
  paint: [
    { id: 'body', ink: 'lime' },
    { id: 'eye', ink: 'ink' },
  ],
  groups: [],
  parts: [],
}

const ball = (extra: Partial<Part> = {}): Part => ({ k: 'ball', c: 'body', d: [10, 10, 10], ...extra })
const recipe = (extra: Partial<Recipe> = {}): Recipe => ({ ...BASE, parts: [ball()], ...extra })
const balls = (count: number, extra: Partial<Part> = {}) => Array.from({ length: count }, () => ball(extra))
const groups = (count: number): Group[] => Array.from({ length: count }, (_, i) => ({ id: `g${i}` }))
const grouped = (count: number) =>
  recipe({ groups: groups(count), parts: groups(count).map(({ id }) => ball({ g: id })) })

const paints = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: i ? `c${i}` : 'body', ink: 'red' as const }))

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

/** 空白を詰めた大きさがちょうど size バイトの設計図。数値の桁を増やして合わせる */
function sized(size: number): Recipe {
  const data = recipe({ parts: Array.from({ length: 100 }, () => ball({ d: [10, 10, 10], p: [1, 1, 1] })) })
  const slots = data.parts.flatMap((part) => [part.d, part.p!].flatMap((values) => [0, 1, 2].map((i) => ({ values, i }))))
  for (const { values, i } of slots) {
    // 小数を足すと、"1" は14字、残りが少なければ "1.5" の3字になる
    const room = size - bytes(data)
    if (room >= 13) values[i] = Number(`${values[i]}.111111111111`)
    else if (room >= 2) values[i] = Number(`${values[i]}.5`)
    else if (room === 1) values[i] = values[i] * 10 + 1
  }
  assert.equal(bytes(data), size)
  return data
}

const boundaries: [string, ok: Recipe, over: Recipe][] = [
  ['部品 100', recipe({ parts: balls(100) }), recipe({ parts: balls(101) })],
  [
    '展開後の部品 180',
    recipe({ parts: [...balls(5, { rep: [32, 1, 0, 0] }), ball({ rep: [20, 1, 0, 0] })] }),
    recipe({ parts: [...balls(5, { rep: [32, 1, 0, 0] }), ball({ rep: [21, 1, 0, 0] })] }),
  ],
  ['大きさ 10 KiB', sized(10240), sized(10241)],
  ['組 24', grouped(24), grouped(25)],
  [
    '入れ子の深さ 1（組の中に組は作れない）',
    grouped(1),
    { ...grouped(1), groups: [{ id: 'g0', g: 'g0' } as Group] },
  ],
  ['色 14', recipe({ paint: paints(14) }), recipe({ paint: paints(15) })],
  ['位置 150', recipe({ parts: [ball({ p: [150, 0, 0] })] }), recipe({ parts: [ball({ p: [150.01, 0, 0] })] })],
  ['角度 360', recipe({ parts: [ball({ r: [360, 0, 0] })] }), recipe({ parts: [ball({ r: [361, 0, 0] })] })],
  ['繰り返し 32', recipe({ parts: [ball({ rep: [32] })] }), recipe({ parts: [ball({ rep: [33] })] })],
  ['最長辺 160', recipe({ parts: [ball({ d: [150, 9, 9] }), ball({ p: [-80, 0, 0] })] }), recipe({ parts: [ball({ d: [150, 9, 9] }), ball({ p: [-81, 0, 0] })] })],
  ['最長辺の下限 10', recipe(), recipe({ parts: [ball({ d: [9, 9, 9] })] })],
  [
    '印字 8字',
    recipe({ parts: [ball(), ball({ k: 'text', d: [8, 4], text: 'あ'.repeat(8) })] }),
    recipe({ parts: [ball(), ball({ k: 'text', d: [8, 4], text: 'あ'.repeat(9) })] }),
  ],
]

for (const [name, ok, over] of boundaries) {
  test(`G23 上限はちょうどなら通り、超えると通らない: ${name}`, () => {
    checkRecipe(ok)
    assert.throws(() => checkRecipe(over), /設計図/)
  })
}

test('決まりに合わない設計図は通らない', () => {
  const broken: unknown[] = [
    null,
    {},
    { ...recipe(), v: 2 },
    recipe({ paint: [] }),
    { ...recipe(), paint: [{ id: 'body', ink: 'clay' }] },
    { ...recipe(), paint: [{ id: 'body', ink: 'red', finish: 'shiny' }] },
    { ...recipe(), name: 'カエル' },
    recipe({ parts: [] }),
    recipe({ parts: [ball({ c: 'none' })] }),
    recipe({ parts: [ball({ g: 'none' })] }),
    recipe({ parts: [ball({ role: 'print' })] }),
    recipe({ parts: [ball({ d: [10, 10, NaN] })] }),
    recipe({ parts: [ball({ k: 'cut', d: [4, 1, 0, 0, 10, 10, 10, 0, 0, 10] })] }),
    recipe({ groups: groups(1) }),
    recipe({ touch: 'press' }),
    recipe({ touch: 'flash' }),
  ]
  for (const data of broken) assert.throws(() => checkRecipe(data), /設計図/, JSON.stringify(data))
})

test('撮影角度は省略でき、上下は回せる範囲まで', () => {
  for (const sign of [-1, 1]) {
    checkRecipe(recipe({ yaw: sign * 360, pitch: sign * 85 }))
    assert.throws(() => checkRecipe(recipe({ yaw: sign * 361 })), /撮影角度/)
    assert.throws(() => checkRecipe(recipe({ pitch: sign * 86 })), /撮影角度/)
  }
})

test('説明の見本は、そのまま通る', () => {
  const samples = [...guide.matchAll(/```json\n([\s\S]*?)```/g)]
  assert.equal(samples.length, 2)
  for (const [, json] of samples) checkRecipe(JSON.parse(json))
})

test('押し込み量は press だけに使える', () => {
  const key = recipe({ touch: 'press', parts: [ball({ go: 'both' })] })
  checkRecipe(key)
  checkRecipe({ ...key, stroke: 24 })
  for (const stroke of [0, -1, 24.01, Infinity]) assert.throws(() => checkRecipe({ ...key, stroke }), /設計図/)
  assert.throws(() => checkRecipe(recipe({ stroke: 5 })), /設計図/)
})

test('仕上げは、どれも通る', () => {
  for (const finish of FINISHES) checkRecipe(recipe({ paint: [{ id: 'body', ink: 'ice', finish }] }))
})

test('API に頼む形に、構造化出力が受け付けない書き方が無い', () => {
  // 使ってよい書き方を挙げる。再帰（$ref）、oneOf、not、数値の上下限、minItems などは、ここに無いので落ちる
  const allowed = ['type', 'properties', 'required', 'additionalProperties', 'items', 'enum']
  const walk = (schema: any) => {
    for (const key of Object.keys(schema)) assert.ok(allowed.includes(key), key)
    assert.ok(['object', 'array', 'string', 'number', 'integer', 'boolean'].includes(schema.type), schema.type)
    if (schema.type === 'object') {
      assert.equal(schema.additionalProperties, false)
      Object.values(schema.properties).forEach(walk)
    }
    if (schema.type === 'array') walk(schema.items)
  }
  walk(ANSWER_SCHEMA)
})

test('書き方の指示は、説明と数の決まりと断る物を含み、毎回同じ', () => {
  const text = instructions(guide)
  assert.ok(text.includes(guide))
  assert.ok(text.includes('## 断る物') && text.includes('## 数の決まり'))
  assert.equal(instructions(guide), text)
})
