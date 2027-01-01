// 言葉からの作成1回の、始め方と終え方。AI の答えは代役で止めて、途中の状態を作る
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DESIGNS, hold } from '../../scripts/store.ts'
import {
  aiRequests,
  call,
  insertMakes,
  make,
  makeItem,
  placeSet,
  post,
  registeredUser,
  rejects,
  sql,
  until,
  type User,
} from './helpers.ts'

const look = { color: '#ff6644', capsuleColor: '#ff6644', shape: 'box' }

async function draft() {
  const user = await registeredUser()
  return { user, set: await placeSet({ creator: user, status: 'draft' }) }
}
const begin = (user: User, machineId: string, words = 'ねるカエル', itemId?: string, id: string = randomUUID()) =>
  make(user, 'item', { id, machineId, words, itemId })
/** AI の答えを待っている回。release すると答えが返り、done が依頼の返事になる */
async function waiting(user: User, machineId: string, words = 'ねるカエル', itemId?: string) {
  const id = randomUUID()
  const held = hold('POST /v1/messages')
  const done = begin(user, machineId, words, itemId, id)
  await held.arrived
  return { id, done, release: held.release }
}
const machine = (user: User, id: string) => call(user, 'get_machine', { machine_id: id })
const left = async (user: User, id: string): Promise<number> => (await machine(user, id)).makesLeft
const age = (setId: string, minutes: number) =>
  sql('UPDATE makes SET created_at = ? WHERE set_id = ?', new Date(Date.now() - minutes * 60_000).toISOString(), setId)
const calls = async () => (await aiRequests()).length
/** 並べた品は設計図が仮の物なので、直す前に本物の設計図にする */
const editable = (itemId: string) =>
  sql('UPDATE items SET recipe = ? WHERE id = ?', JSON.stringify(DESIGNS[0].recipe), itemId)

test('G21 利用者は作成の関数を呼べない', async () => {
  const { user, set } = await draft()
  const body = { make_id: randomUUID(), id: randomUUID(), user_id: user.id, machine_id: set.id, words: 'カエル' }
  for (const fn of ['begin_make', 'finish_make', 'drop_make', 'begin_plan', 'finish_plan']) {
    assert.deepEqual(await post(`/rpc/${fn}`, { token: user.token, body }), { status: 404, data: { error: 'not_found' } }, fn)
    assert.equal((await post(`/rpc/${fn}`, { body })).status, 401, fn)
  }
})

test('G21 save_set に設計図と言葉を混ぜても変わらない', async () => {
  const { user, set } = await draft()
  const before = (await machine(user, set.id)).items
  const items = set.items.map((i) => ({ ...i, recipe: { forged: true }, words: 'すりかえ' }))
  await call(user, 'save_set', { machine_id: set.id, draft: { name: set.name, ...look, recipe: {}, items } })
  assert.deepEqual((await machine(user, set.id)).items, before)
})

test('言葉は1〜60字で、直す品はそのセットの物', async () => {
  const { user, set } = await draft()
  const other = await draft()
  const before = await calls()
  for (const [words, itemId] of [['', undefined], ['あ'.repeat(61), undefined], ['カエル', other.set.items[0].id]]) {
    assert.deepEqual((await begin(user, set.id, words, itemId)).data, { error: 'invalid_set' })
  }
  assert.equal(await left(user, set.id), 20)
  assert.equal(await calls(), before)
  assert.equal((await begin(user, set.id, 'あ'.repeat(60))).status, 200)
})

test('G22 18回済んだセットに同時に5回頼むと、成功は2回', async () => {
  const { user, set } = await draft()
  await insertMakes(set.id, 18, { done: true })
  const before = await calls()
  const held = hold('POST /v1/messages')
  const refused: string[] = []
  const sent = Array.from({ length: 5 }, async () => {
    const reply = await begin(user, set.id)
    if (reply.status !== 200) refused.push(reply.data.error)
    return reply
  })
  // 2回は答えを待ち、残りの3回はすぐに断られる
  await until(() => refused.length === 3)
  assert.equal(await left(user, set.id), 0)
  held.release()
  const results = await Promise.all(sent)
  assert.equal(results.filter((r) => r.status === 200).length, 2)
  assert.deepEqual(refused, Array(3).fill('make_limit'))
  assert.equal(await left(user, set.id), 0)
  assert.equal((await calls()) - before, 2)
})

test('G22 できた回と断られた回は数え、失敗した回は数えない', async () => {
  const { user, set } = await draft()
  await makeItem(set.id, user)
  assert.equal(await left(user, set.id), 19)

  const refused = await waiting(user, set.id, 'カエル[断る]')
  assert.equal(await left(user, set.id), 18)
  refused.release()
  assert.deepEqual((await refused.done).data, { error: 'words_refused' })
  assert.equal(await left(user, set.id), 18)
  // 数えた回は、送り直しても取り消せない
  const before = await calls()
  assert.deepEqual((await begin(user, set.id, 'カエル', undefined, refused.id)).data, { error: 'words_refused' })
  assert.equal(await calls(), before)

  const id = randomUUID()
  assert.deepEqual((await begin(user, set.id, 'カエル[混雑]', undefined, id)).data, { error: 'make_failed' })
  assert.equal(await left(user, set.id), 18)
  assert.equal((await sql('SELECT 1 FROM makes WHERE id = ?', id)).length, 0)
  assert.equal((await machine(user, set.id)).items.length, 5)
})

test('G22 済まないまま2分たった回は数えず、後から保存もできない', async () => {
  const { user, set } = await draft()
  await insertMakes(set.id, 20, { minutesAgo: 1 })
  assert.deepEqual((await begin(user, set.id)).data, { error: 'make_limit' })
  await age(set.id, 3)
  assert.equal(await left(user, set.id), 20)

  // 答えを待つ間に2分たった回は、品ができても、断られても、何も書かない
  for (const words of ['カエル', 'カエル[断る]', 'カエル[形式]']) {
    const late = await waiting(user, set.id, words)
    await age(set.id, 3)
    late.release()
    assert.equal((await late.done).status, 500, words)
    const [row] = await sql('SELECT done_at, item_id, error FROM makes WHERE id = ?', late.id)
    assert.deepEqual(row, { done_at: null, item_id: null, error: null }, words)
  }
  assert.equal(await left(user, set.id), 20)
  assert.equal((await machine(user, set.id)).items.length, 4)
})

test('作っている途中のセットは送れない', async () => {
  const { user, set } = await draft()
  const making = await waiting(user, set.id)
  await rejects(user, 'submit_set', { machine_id: set.id }, 'invalid_set')
  await age(set.id, 3)
  await call(user, 'submit_set', { machine_id: set.id })
  making.release()
  assert.equal((await making.done).status, 500)
  assert.equal((await machine(user, set.id)).items.length, 4)
})

test('作っている間に審査へ出たセットと消された品には、保存されない', async () => {
  const { user, set } = await draft()
  const submitted = await waiting(user, set.id)
  await sql("UPDATE sets SET status = 'pending' WHERE id = ?", set.id)
  submitted.release()
  assert.deepEqual((await submitted.done).data, { error: 'make_unusable' })
  assert.equal((await machine(user, set.id)).items.length, 4)

  await sql("UPDATE sets SET status = 'draft' WHERE id = ?", set.id)
  await editable(set.items[0].id)
  const removed = await waiting(user, set.id, 'カエル', set.items[0].id)
  await call(user, 'remove_item', { item_id: set.items[0].id })
  removed.release()
  assert.deepEqual((await removed.done).data, { error: 'make_unusable' })
  const items = (await machine(user, set.id)).items
  assert.equal(items.length, 3)
  assert.ok(items.every(({ id }: { id: string }) => id !== set.items[0].id))
})

test('回数を使い切ったセットも、README の差し戻しで5回作り直せる', async () => {
  const { user, set } = await draft()
  await insertMakes(set.id, 20, { done: true })
  await call(user, 'submit_set', { machine_id: set.id })

  const statement = [...readFileSync('README.md', 'utf8').matchAll(/```sql\n([\s\S]*?)```/g)]
    .flatMap((match) => match[1].split(';'))
    .find((text) => text.includes("status = 'returned'"))!
  const back = () => sql(statement.replace(/^--.*$/gm, '').trim().replace('<理由>', '名前を直してください').replace('<機械の番号>', set.id))
  await back()
  assert.equal(await left(user, set.id), 5)
  // 審査待ちでないセットには効かない
  await back()
  assert.equal(await left(user, set.id), 5)

  await editable(set.items[0].id)
  for (let i = 0; i < 5; i++) await makeItem(set.id, user, { itemId: set.items[0].id })
  assert.deepEqual((await begin(user, set.id)).data, { error: 'make_limit' })
  await call(user, 'submit_set', { machine_id: set.id })
  await back()
  assert.equal(await left(user, set.id), 5)
})
