// テーマから題材を決める所のうち、サーバー無しで確かめられる物：AI への指示、答えの確かめ
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planFor } from '../scripts/store.ts'
import { askPlan, PLAN_SCHEMA, planInstructions, readPlan, type Counts } from '../server/plan.ts'
import { instructions, REFUSALS } from '../server/recipe/request.ts'

/** AI の答え */
const message = (answer: unknown, stop_reason = 'end_turn') => ({
  stop_reason,
  content: [{ type: 'text', text: JSON.stringify(answer) }],
})
const slots = (standard: number, secret: number) =>
  Array.from({ length: standard + secret }, (_, i) => ({ words: `題材${i}`, secret: i >= standard }))
const read = (list: unknown, counts: Counts = {}) => readPlan(message({ refused: false, slots: list }), counts)

test('指定した数と、おまかせの範囲の数の題材は、そのまま使う', () => {
  for (const standard of [undefined, 5, 6, 7, 8]) {
    for (const secret of [undefined, 0, 1, 2]) {
      const made = slots(standard ?? 8, secret ?? 2)
      assert.deepEqual(read(made, { standard, secret }), made)
    }
  }
  assert.equal(read(slots(5, 0))!.length, 5)
})

test('指定と違う数、範囲外の数、空か61字の題材、同じ題材の重なりは使えない', () => {
  const [first, ...rest] = slots(5, 0)
  const cases: [name: string, list: unknown, counts?: Counts][] = [
    ['定番が指定と違う', slots(6, 0), { standard: 5 }],
    ['シークレットが指定と違う', slots(5, 1), { secret: 2 }],
    ['定番が4個', slots(4, 0)],
    ['定番が9個', slots(9, 0)],
    ['シークレットが3個', slots(5, 3)],
    ['空の題材', [{ ...first, words: ' 　' }, ...rest]],
    ['61字の題材', [{ ...first, words: 'あ'.repeat(61) }, ...rest]],
    ['同じ題材', [{ ...first, words: ` ${rest[0].words} ` }, ...rest]],
    ['一覧が無い', undefined],
    ['項目が足りない', [{ words: 'a' }, ...rest]],
  ]
  for (const [name, list, counts] of cases) assert.throws(() => read(list, counts), Error, name)
  // 長さは文字の数。60字はそのまま使う
  assert.ok(read([{ ...first, words: '🍙'.repeat(60) }, ...rest]))
  assert.throws(() => readPlan(message({ refused: false }, 'max_tokens'), {}))
})

test('断る答えは null', () => {
  assert.equal(readPlan(message({ refused: true }), {}), null)
  assert.equal(readPlan(message({}, 'refusal'), {}), null)
})

test('指示は、個数の指定か、テーマが示す個数に合わせることを書き、断る題材は品作りと同じ', () => {
  const free = planInstructions({})
  assert.ok(free.includes('テーマが個数を示せば、それを定番の数にする（「〇〇の7つ道具」は定番7個）'))
  assert.ok(free.includes('シークレットの数：おまかせ。0〜2個'))
  const fixed = planInstructions({ standard: 8, secret: 0 })
  assert.ok(fixed.includes('定番の数：8個') && fixed.includes('シークレットの数：0個'))
  assert.ok(!fixed.includes('7つ道具'))
  for (const text of [free, instructions('', [])]) assert.ok(text.includes(REFUSALS))
})

test('AI には、テーマだけを利用者の言葉として、少ない考える量と45秒の打ち切りで頼む', async () => {
  let sent: any
  let options: any
  await askPlan({ messages: { create: async (...args) => (([sent, options] = args), message({ refused: true })) } }, 'お風呂', {})
  assert.equal(sent.model, 'claude-sonnet-5-6')
  assert.deepEqual(sent.messages, [{ role: 'user', content: 'お風呂' }])
  assert.deepEqual(sent.output_config, { effort: 'low', format: { type: 'json_schema', schema: PLAN_SCHEMA } })
  assert.ok(!('thinking' in sent))
  assert.equal(options.maxRetries, 0)
  assert.ok(options.signal instanceof AbortSignal)
})

test('試験用の代役は、「7つ道具」に定番7個を返す', () => {
  const made = planFor('忍者の7つ道具', planInstructions({}))
  assert.deepEqual(read(made), made)
  assert.equal(made.filter((slot) => !slot.secret).length, 7)
})
