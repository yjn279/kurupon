import Anthropic from '@anthropic-ai/sdk'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { anthropicEnv, answerFor } from '../scripts/store.ts'
import { ask, TIMEOUT_MS } from '../supabase/functions/_shared/make.ts'
import { ANSWER_SCHEMA } from '../supabase/functions/_shared/recipe/request.ts'
import {
  admin,
  anonymousUser,
  apiUrl,
  call,
  giveItem,
  placeSet,
  registeredUser,
  type User,
} from './helpers.ts'

const storeUrl = 'http://127.0.0.1:8787'

/** 呼び出しごとに違う言葉。代役に届いた依頼を見分ける */
const words = (mark = '') => `ねるカエル${mark}${randomUUID().slice(0, 8)}`

const asked = async (said: string): Promise<any[]> =>
  (await (await fetch(`${storeUrl}/v1/messages`)).json()).filter((body: any) => body.messages[0].content === said)

/** id を指定しなければ、毎回新しい番号で送る */
async function makeItem(user: User, body: object) {
  const { data } = await user.client.auth.getSession()
  const response = await fetch(`${apiUrl}/functions/v1/make-item`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session!.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: randomUUID(), ...body }),
  })
  const text = await response.text()
  assert.ok(!text.includes(anthropicEnv().ANTHROPIC_API_KEY), '鍵が応答に出ない')
  return { status: response.status, body: JSON.parse(text) }
}

async function draft() {
  const user = await registeredUser()
  return { user, set: await placeSet({ creator: user, status: 'draft' }) }
}

const machine = async (user: User, id: string) =>
  (await call<any[]>(user, 'list_machines')).find((m) => m.id === id)

test('言葉から品ができ、同じ品を作り直せる', async () => {
  const { user, set } = await draft()
  const said = words()
  const made = await makeItem(user, { machineId: set.id, words: said })
  assert.equal(made.status, 200)
  assert.equal(made.body.name, answerFor(said).name)
  assert.equal(made.body.words, said)
  assert.deepEqual(made.body.recipe, answerFor(said).recipe)

  const again = await makeItem(user, { machineId: set.id, words: words(), itemId: made.body.id })
  assert.equal(again.body.id, made.body.id)
  const after = await machine(user, set.id)
  assert.equal(after.items.length, 5)
  assert.equal(after.makesLeft, 18)

  const [sent, ...rest] = await asked(said)
  assert.equal(rest.length, 0)
  assert.equal(sent.model, 'claude-sonnet-5-6')
  assert.equal(sent.max_tokens, 8000)
  assert.equal(sent.output_config.effort, 'medium')
  assert.deepEqual(sent.output_config.format, { type: 'json_schema', schema: ANSWER_SCHEMA })
  // 固定の指示だけをキャッシュし、利用者の言葉はその後ろに置く
  assert.deepEqual(sent.system[0].cache_control, { type: 'ephemeral' })
  assert.ok(sent.system[0].text.includes('# 設計図の書き方'))
  assert.ok(!sent.system[0].text.includes(said))
  assert.deepEqual(sent.messages, [{ role: 'user', content: said }])
  assert.ok(!('fallbacks' in sent) && !('thinking' in sent))
})

const results: [mark: string, error: 'words_refused' | 'make_unusable' | 'make_failed'][] = [
  ['[断る]', 'words_refused'],
  ['[refusal]', 'words_refused'],
  ['[max_tokens]', 'make_unusable'],
  ['[context]', 'make_unusable'],
  ['[schema]', 'make_unusable'],
  ['[pause]', 'make_unusable'],
  ['[形式]', 'make_unusable'],
  ['[仕掛けなし]', 'make_unusable'],
  ['[長い名前]', 'make_unusable'],
  ['[混雑]', 'make_failed'],
  ['[切断]', 'make_failed'],
]

test('G23 作れなかった結果は、表のとおりのエラーと回数になり、保存されない', async () => {
  const { user, set } = await draft()
  const before = (await machine(user, set.id)).items
  let left = 20
  for (const [mark, error] of results) {
    const said = words(mark)
    const made = await makeItem(user, { machineId: set.id, words: said, itemId: set.items[0].id })
    assert.deepEqual(made.body, { error }, mark)
    assert.equal(made.status, error === 'words_refused' ? 400 : 502, mark)
    // 答えが返った回は数える。make_failed は、答えが返っていない
    if (error !== 'make_failed') left--
    const after = await machine(user, set.id)
    assert.equal(after.makesLeft, left, mark)
    assert.deepEqual(after.items, before, mark)
    // 自動で頼み直さない
    assert.equal((await asked(said)).length, 1, mark)
  }
})

test('G22 答えを待つ間に作り直す品を消しても、回数は減る', async () => {
  const { user, set } = await draft()
  const said = words('[遅い]')
  const making = makeItem(user, { machineId: set.id, words: said, itemId: set.items[0].id })
  while ((await asked(said)).length === 0) await new Promise((resolve) => setTimeout(resolve, 100))
  await call(user, 'remove_item', { item_id: set.items[0].id })
  assert.deepEqual((await making).body, { error: 'make_unusable' })
  assert.equal((await machine(user, set.id)).makesLeft, 19)
})

test('時間切れは、答えを待たずに打ち切る', async () => {
  assert.ok(TIMEOUT_MS < 50_000)
  const client = new Anthropic({ apiKey: anthropicEnv().ANTHROPIC_API_KEY, baseURL: storeUrl })
  const said = words('[無応答]')
  const started = Date.now()
  await assert.rejects(ask(client, said, '', 500) as Promise<unknown>, Anthropic.APIUserAbortError)
  assert.ok(Date.now() - started < 5000)
  assert.equal((await asked(said)).length, 1)
})

test('G22 18回済んだセットに同時に5回頼むと、成功は2回で、API に届くのも2回', async () => {
  const { user, set } = await draft()
  const done_at = new Date().toISOString()
  assert.ifError((await admin.from('makes').insert(Array.from({ length: 18 }, () => ({ id: randomUUID(), set_id: set.id, done_at })))).error)
  const said = words()
  const made = await Promise.all(Array.from({ length: 5 }, () => makeItem(user, { machineId: set.id, words: said })))
  assert.equal(made.filter((r) => r.status === 200).length, 2)
  assert.deepEqual(
    made.filter((r) => r.status !== 200).map((r) => r.body),
    Array(3).fill({ error: 'make_limit' }),
  )
  assert.equal((await asked(said)).length, 2)
})

test('G5 直せないセットには作れず、API を呼ばない', async () => {
  const { user, set } = await draft()
  const pulled = await placeSet({ creator: user, status: 'returned' })
  await giveItem(await registeredUser(), pulled.items[0].id)
  const others = (await draft()).set
  const locked = await Promise.all(['pending', 'live', 'closed'].map((status) => placeSet({ creator: user, status })))
  const said = words()
  for (const target of [...locked, others, pulled]) {
    const made = await makeItem(user, { machineId: target.id, words: said })
    assert.deepEqual(made.body, { error: 'invalid_set' })
  }
  // 他人の品の番号と、言葉の長さ
  for (const body of [
    { machineId: set.id, words: said, itemId: others.items[0].id },
    { machineId: set.id, words: '' },
    { machineId: set.id, words: said.padEnd(61, 'あ') },
    { machineId: set.id },
  ]) {
    assert.deepEqual((await makeItem(user, body)).body, { error: 'invalid_set' })
  }
  assert.equal((await asked(said)).length, 0)
  assert.equal((await asked('')).length, 0)
  assert.equal((await asked(said.padEnd(61, 'あ'))).length, 0)
})

test('G21 make-item に設計図を混ぜて送っても、保存されるのは API の答え', async () => {
  const { user, set } = await draft()
  const said = words()
  const forged = { ...answerFor(said).recipe, paint: [] }
  const made = await makeItem(user, { machineId: set.id, words: said, recipe: forged, name: 'すりかえ' })
  assert.deepEqual(made.body.recipe, answerFor(said).recipe)
  assert.equal(made.body.name, answerFor(said).name)
})

test('同じ番号の送り直しは、AI を呼ばずに最初の結果を返す', async () => {
  const { user, set } = await draft()
  const cases: [mark: string, status: number][] = [
    ['', 200],
    ['[断る]', 400],
    ['[形式]', 502],
  ]
  for (const [mark, status] of cases) {
    const said = words(mark)
    const body = { id: randomUUID(), machineId: set.id, words: said }
    const first = await makeItem(user, body)
    assert.equal(first.status, status, mark)
    assert.deepEqual(await makeItem(user, body), first, mark)
    // 言葉が違っても、最初の結果
    assert.deepEqual(await makeItem(user, { ...body, words: words() }), first, mark)
    assert.equal((await asked(said)).length, 1, mark)
  }
  assert.equal((await machine(user, set.id)).makesLeft, 17)
  assert.equal((await machine(user, set.id)).items.length, 5)
})

test('作っている途中の番号は make_running で、審査に出した後に届いても品を返す', async () => {
  const { user, set } = await draft()
  const said = words('[遅い]')
  const body = { id: randomUUID(), machineId: set.id, words: said }
  const both = await Promise.all([makeItem(user, body), makeItem(user, body)])
  const [made, running] = both.sort((a, b) => a.status - b.status)
  assert.equal(made.status, 200)
  assert.deepEqual(running, { status: 409, body: { error: 'make_running' } })

  await call(user, 'submit_set', { machine_id: set.id })
  assert.deepEqual(await makeItem(user, body), made)
  assert.equal((await asked(said)).length, 1)
  assert.equal((await machine(user, set.id)).makesLeft, 19)
})

test('AI が答えなかった回と、途中で止まった回は、同じ番号で作り直せる', async () => {
  const { user, set } = await draft()
  const said = words('[混雑]')
  const body = { id: randomUUID(), machineId: set.id, words: said }
  assert.deepEqual((await makeItem(user, body)).body, { error: 'make_failed' })
  assert.deepEqual((await makeItem(user, body)).body, { error: 'make_failed' })
  assert.equal((await asked(said)).length, 2)
  assert.equal((await machine(user, set.id)).makesLeft, 20)

  const id = randomUUID()
  const created_at = new Date(Date.now() - 3 * 60_000).toISOString()
  assert.ifError((await admin.from('makes').insert({ id, set_id: set.id, created_at })).error)
  assert.equal((await makeItem(user, { id, machineId: set.id, words: words() })).status, 200)
  assert.equal((await machine(user, set.id)).makesLeft, 19)
})

test('保存した品が消された番号は invalid_set。ほかの利用者の番号も invalid_set で、AI を呼ばない', async () => {
  const { user, set } = await draft()
  const body = { id: randomUUID(), machineId: set.id, words: words() }
  const made = await makeItem(user, body)

  const other = await draft()
  const said = words()
  const stolen = await makeItem(other.user, { id: body.id, machineId: other.set.id, words: said })
  assert.deepEqual(stolen.body, { error: 'invalid_set' })
  assert.equal((await asked(said)).length, 0)
  assert.equal((await machine(other.user, other.set.id)).makesLeft, 20)

  await call(user, 'remove_item', { item_id: made.body.id })
  assert.deepEqual((await makeItem(user, body)).body, { error: 'invalid_set' })
  assert.equal((await machine(user, set.id)).makesLeft, 19)
})

test('匿名の利用者は作れない', async () => {
  const user = await anonymousUser()
  const set = await placeSet({ creator: user, status: 'draft' })
  const said = words()
  const made = await makeItem(user, { machineId: set.id, words: said })
  assert.equal(made.status, 401)
  assert.deepEqual(made.body, { error: 'sign_in_required' })
  assert.equal((await asked(said)).length, 0)
})
