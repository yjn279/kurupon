import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  admin,
  call,
  execute,
  makeItem,
  newClient,
  placeSet,
  registeredUser,
  rejects,
  type User,
  look,
} from './helpers.ts'

async function draft() {
  const user = await registeredUser()
  return { user, set: await placeSet({ creator: user, status: 'draft' }) }
}
const begin = (user: User, machine_id: string, words = 'ねるカエル', item_id?: string, id: string = randomUUID()) =>
  admin.rpc('begin_make', { id, user_id: user.id, machine_id, words, item_id })
const begun = async (user: User, machineId: string): Promise<string> => {
  const id = randomUUID()
  assert.ifError((await begin(user, machineId, undefined, undefined, id)).error)
  return id
}
const finish = (make_id: string) =>
  admin.rpc('finish_make', { make_id, name: 'カエル', words: 'ねるカエル', recipe: { late: true }, label: 8 })
const drop = (make_id: string, error?: string) => admin.rpc('drop_make', { make_id, error })
const machine = async (user: User, id: string) =>
  (await call<any[]>(user, 'list_machines')).find((m) => m.id === id)
const left = async (user: User, id: string): Promise<number> => (await machine(user, id)).makesLeft
const insertMakes = async (setId: string, count: number, row: object) =>
  assert.ifError((await admin.from('makes').insert(Array.from({ length: count }, () => ({ id: randomUUID(), set_id: setId, ...row })))).error)
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

test('G21 利用者は作成の関数を呼べない', async () => {
  const { user, set } = await draft()
  const id = randomUUID()
  const calls: [string, object][] = [
    ['begin_make', { id, user_id: user.id, machine_id: set.id, words: 'カエル' }],
    ['finish_make', { make_id: id, name: 'カエル', words: 'カエル', recipe: {}, label: 8 }],
    ['drop_make', { make_id: id }],
  ]
  for (const client of [user.client, newClient()]) {
    for (const [fn, args] of calls) {
      const { error } = await client.rpc(fn, args)
      assert.equal(error?.code, '42501', fn)
    }
  }
})

test('G21 save_set に設計図と言葉を混ぜても変わらない', async () => {
  const { user, set } = await draft()
  const before = (await machine(user, set.id)).items
  const items = set.items.map((i) => ({ ...i, recipe: { forged: true }, words: 'すりかえ' }))
  await call(user, 'save_set', { machine_id: set.id, draft: { name: set.name, ...look('#ff6644'), recipe: {}, items } })
  assert.deepEqual((await machine(user, set.id)).items, before)
})

test('言葉は1〜60字で、直す品はそのセットの物', async () => {
  const { user, set } = await draft()
  const other = await draft()
  for (const [words, itemId] of [['', undefined], ['あ'.repeat(61), undefined], ['カエル', other.set.items[0].id]]) {
    assert.equal((await begin(user, set.id, words, itemId)).error?.message, 'invalid_set')
  }
  assert.equal(await left(user, set.id), 20)
  assert.ifError((await begin(user, set.id, 'あ'.repeat(60))).error)
})

test('G22 18回済んだセットに同時に5回頼むと、成功は2回', async () => {
  const { user, set } = await draft()
  await insertMakes(set.id, 18, { done_at: new Date().toISOString() })
  // 接続を先に並列で開いておき、後の呼び出しが確実に重なるようにする
  await Promise.all(Array.from({ length: 5 }, () => admin.from('makes').select('id').limit(1)))
  const results = await Promise.all(Array.from({ length: 5 }, () => begin(user, set.id)))
  assert.equal(results.filter((r) => !r.error).length, 2)
  assert.deepEqual(results.flatMap((r) => (r.error ? [r.error.message] : [])), Array(3).fill('make_limit'))
  assert.equal(await left(user, set.id), 0)
})

test('G22 できた回と断られた回は数え、失敗した回は数えない', async () => {
  const { user, set } = await draft()
  await makeItem(set.id, user)
  assert.equal(await left(user, set.id), 19)

  const refused = await begun(user, set.id)
  assert.equal(await left(user, set.id), 18)
  assert.ifError((await drop(refused, 'words_refused')).error)
  assert.equal(await left(user, set.id), 18)
  // 数えた回は、取り消せない
  assert.equal((await drop(refused)).error?.message, 'make_failed')

  const failed = await begun(user, set.id)
  assert.ifError((await drop(failed)).error)
  assert.equal(await left(user, set.id), 18)
  assert.equal((await finish(failed)).error?.message, 'make_failed')
  assert.equal((await machine(user, set.id)).items.length, 5)
})

test('G22 済まないまま2分たった回は数えず、後から保存もできない', async () => {
  const { user, set } = await draft()
  await insertMakes(set.id, 20, { created_at: minutesAgo(1) })
  assert.equal((await begin(user, set.id)).error?.message, 'make_limit')
  assert.ifError((await admin.from('makes').update({ created_at: minutesAgo(3) }).eq('set_id', set.id)).error)
  assert.equal(await left(user, set.id), 20)

  const { data } = await admin.from('makes').select('id').eq('set_id', set.id).limit(1).single()
  assert.equal((await finish(data!.id)).error?.message, 'make_failed')
  assert.equal((await drop(data!.id, 'make_failed')).error?.message, 'make_failed')
  assert.equal(await left(user, set.id), 20)
  assert.equal((await machine(user, set.id)).items.length, 4)
})

test('作っている途中のセットは送れない', async () => {
  const { user, set } = await draft()
  const make = await begun(user, set.id)
  await rejects(user, 'submit_set', { machine_id: set.id }, 'invalid_set')
  assert.ifError((await admin.from('makes').update({ created_at: minutesAgo(3) }).eq('id', make)).error)
  await call(user, 'submit_set', { machine_id: set.id })
})

test('作っている間に審査へ出たセットと消された品には、保存されない', async () => {
  const { user, set } = await draft()
  const submitted = await begun(user, set.id)
  assert.ifError((await admin.from('sets').update({ status: 'pending' }).eq('id', set.id)).error)
  assert.equal((await finish(submitted)).error?.message, 'invalid_set')

  assert.ifError((await admin.from('sets').update({ status: 'draft' }).eq('id', set.id)).error)
  const removed = randomUUID()
  assert.ifError((await begin(user, set.id, 'カエル', set.items[0].id, removed)).error)
  await call(user, 'remove_item', { item_id: set.items[0].id })
  const late = await admin.rpc('finish_make', {
    make_id: removed, name: 'カエル', words: 'カエル', recipe: {}, label: 8, item_id: set.items[0].id,
  })
  assert.equal(late.error?.message, 'invalid_set')
  assert.equal((await machine(user, set.id)).items.length, 3)
})

test('回数を使い切ったセットも、README の差し戻しで5回作り直せる', async () => {
  const { user, set } = await draft()
  await insertMakes(set.id, 20, { done_at: new Date().toISOString() })
  await call(user, 'submit_set', { machine_id: set.id })

  const statement = [...readFileSync('README.md', 'utf8').matchAll(/```sql\n([\s\S]*?)```/g)]
    .flatMap((match) => match[1].split(';'))
    .find((sql) => sql.includes("status = 'returned'"))!
  const back = () => execute(statement.replace('<理由>', '名前を直してください').replace('<機械の番号>', set.id))
  back()
  assert.equal(await left(user, set.id), 5)
  // 審査待ちでないセットには効かない
  back()
  assert.equal(await left(user, set.id), 5)

  for (let i = 0; i < 5; i++) await makeItem(set.id, user, { itemId: set.items[0].id })
  assert.equal((await begin(user, set.id)).error?.message, 'make_limit')
  await call(user, 'submit_set', { machine_id: set.id })
  back()
  assert.equal(await left(user, set.id), 5)
})
