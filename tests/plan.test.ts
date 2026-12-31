// テーマから題材を決める所のうち、サーバー無しで確かめられる物：AI への指示、答えの確かめ、見本版の代役
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planFor } from '../scripts/store.ts'
import { createApi } from '../src/lib/demo/api.ts'
import { ApiError } from '../src/lib/errors.ts'
import { askPlan, PLAN_SCHEMA, planInstructions, readPlan, type Counts } from '../supabase/functions/_shared/plan.ts'
import { instructions, REFUSALS } from '../supabase/functions/_shared/recipe/request.ts'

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

const stored = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
} as Storage

const fails = (run: Promise<unknown>, code: ApiError['code']) =>
  assert.rejects(run, (error) => error instanceof ApiError && error.code === code, code)

test('見本版は、同じ決まりで題材を決め、品を同時に作れる', async () => {
  let id = 0
  const platform = {
    newId: () => `id-${id++}`,
    purchase: async () => ({ jws: '', finish: async () => {} }),
  } as unknown as Parameters<typeof createApi>[0]
  let app = createApi(platform)
  await app.signInWithApple()
  const set = 'set'
  await app.startSet(set, '風呂', { color: '#193fff', capsuleColor: '#193fff', shape: 'box' })
  const machine = async () => (await app.listMachines()).find((m) => m.id === set)!
  assert.equal((await machine()).theme, null)

  await fails(app.planSet(platform.newId(), set, ''), 'invalid_set')
  await fails(app.planSet(platform.newId(), set, 'あ'.repeat(61)), 'invalid_set')
  await fails(app.planSet(platform.newId(), set, '風呂', 4), 'invalid_set')
  await fails(app.planSet(platform.newId(), set, '風呂', 9), 'invalid_set')
  await fails(app.planSet(platform.newId(), set, '風呂', 5, 3), 'invalid_set')

  // 同時に2回頼むと片方は作っている途中で、送り直すと同じ題材
  const theme = 'あ'.repeat(60)
  const both = await Promise.allSettled([app.planSet(platform.newId(), set, theme), app.planSet(platform.newId(), set, theme)])
  const [made] = both.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  assert.deepEqual(both.flatMap((r) => (r.status === 'rejected' ? [r.reason.code] : [])), ['make_running'])
  assert.deepEqual(read(made, { standard: 6, secret: 1 }), made)
  assert.deepEqual(await app.planSet(platform.newId(), set, '別のテーマ', 8, 0), made)
  assert.equal((await machine()).theme, theme)
  assert.equal((await machine()).makesLeft, 20)

  await Promise.all(
    made.slice(2).map(({ words, secret }, i) => app.makeItem(`make-${i}`, set, words, undefined, secret)),
  )
  const { items, makesLeft } = await machine()
  assert.equal(items.length, 5)
  assert.equal(items.filter((item) => item.secret).length, 1)
  assert.equal(makesLeft, 15)
  // 直すと、形（部品の一覧）と品名と言葉はそのままで、いちばん大きい色だけが替わる
  const [before] = items
  const after = await app.makeItem('edit', set, '色を変える', before.id)
  const [first, ...others] = after.recipe.paint
  assert.notEqual(first.ink, before.recipe.paint[0].ink)
  assert.deepEqual(others, before.recipe.paint.slice(1))
  assert.deepEqual({ ...after, recipe: { ...after.recipe, paint: before.recipe.paint } }, before)
  assert.equal((await machine()).makesLeft, 14)
  // 同じ番号がもう一度届いても、直した品を返すだけで、色も残りの回数も変わらない
  assert.deepEqual(await app.makeItem('edit', set, '色を変える', before.id), after)
  assert.equal((await machine()).makesLeft, 14)
  // 定番4種があれば、残りの席が無くても審査に出せる
  await app.submitSet(set)
  // 審査に出した機械の品は、直すのも消すのもできない
  await fails(app.removeItem(items[0].id), 'invalid_set')
  await fails(app.makeItem('again', set, 'いす', items[0].id), 'invalid_set')

  // 指定した数。品のある機械では始められない
  await app.buyCoins(10)
  await app.startSet('second', '指定', { color: '#193fff', capsuleColor: '#193fff', shape: 'box' })
  await app.makeItem('plus', 'second', 'いす')
  await fails(app.planSet(platform.newId(), 'second', 'お風呂'), 'invalid_set')
  await app.startSet('third', '指定', { color: '#193fff', capsuleColor: '#193fff', shape: 'box' })
  const chosen = await app.planSet(platform.newId(), 'third', 'お風呂', 8, 2)
  assert.deepEqual(read(chosen, { standard: 8, secret: 2 }), chosen)

  // 残りが1台分の10回に足りない機械では始められない。20回のうち11回を使った状態を、端末の保存に作る
  await app.startSet('used', '指定', { color: '#193fff', capsuleColor: '#193fff', shape: 'box' })
  const kept = JSON.parse(stored.get('kurupon-demo')!)
  for (let i = 0; i < 11; i++) kept.makes[`used-${i}`] = { setId: 'used', done: true }
  stored.set('kurupon-demo', JSON.stringify(kept))
  app = createApi(platform)
  await fails(app.planSet(platform.newId(), 'used', 'お風呂'), 'make_limit')
  assert.equal((await app.listMachines()).find((m) => m.id === 'used')!.makesLeft, 9)
})
