// テーマから題材を決めて、1台分を作る（サーバー）。npm run server と npm run store を使う
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { admin, apiUrl, call, placeSet, registeredUser, rejects, until, type User } from './helpers.ts'

const storeUrl = 'http://127.0.0.1:8787'

/** 呼び出しごとに違うテーマ。代役に届いた依頼を見分ける */
const themed = (mark = '') => `お風呂${mark}${randomUUID().slice(0, 8)}`

const asked = async (said: string): Promise<any[]> =>
  (await (await fetch(`${storeUrl}/v1/messages`)).json()).filter((body: any) => body.messages[0].content === said)

async function send(user: User, name: 'plan-set' | 'make-item', body: object) {
  const { data } = await user.client.auth.getSession()
  const response = await fetch(`${apiUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session!.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}
const planSet = (user: User, machineId: string, theme: string, standard?: number, secret?: number) =>
  send(user, 'plan-set', { id: randomUUID(), machineId, theme, standard, secret })
const makeItem = (user: User, machineId: string, { words, secret }: { words: string; secret: boolean }) =>
  send(user, 'make-item', { id: randomUUID(), machineId, words, secret })

async function draft() {
  const user = await registeredUser()
  return { user, set: await placeSet({ creator: user, status: 'draft', standard: 0 }) }
}

const machine = async (user: User, id: string) =>
  (await call<any[]>(user, 'list_machines')).find((m) => m.id === id)

test('テーマから題材を決めると回数は減らず、送り直しは AI を呼ばずに同じ題材を返す', async () => {
  const { user, set } = await draft()
  const theme = themed()
  const first = await planSet(user, set.id, theme)
  assert.equal(first.status, 200)
  assert.equal(first.body.length, 7)
  assert.deepEqual(await planSet(user, set.id, themed(), 8, 0), first)

  const after = await machine(user, set.id)
  assert.deepEqual([after.theme, after.makesLeft, after.items], [theme, 20, []])
  const [sent, ...rest] = await asked(theme)
  assert.equal(rest.length, 0)
  assert.equal(sent.output_config.effort, 'low')

  // ほかの利用者には、題材もテーマも返さない
  const other = (await draft()).user
  assert.deepEqual((await planSet(other, set.id, themed())).body, { error: 'invalid_set' })
  assert.ifError((await admin.from('sets').update({ status: 'live' }).eq('id', set.id)).error)
  assert.equal((await machine(other, set.id)).theme, null)
})

test('指定した数の席ができ、品はシークレットの別を保って同時に作れる', async () => {
  const { user, set } = await draft()
  const { body: slots } = await planSet(user, set.id, themed(), 8, 2)
  assert.equal(slots.length, 10)
  const made = await Promise.all(slots.map((slot: any) => makeItem(user, set.id, slot)))
  assert.deepEqual(made.map((r) => r.status), Array(10).fill(200))
  assert.deepEqual(made.map((r) => r.body.secret), slots.map((slot: any) => slot.secret))
  const after = await machine(user, set.id)
  assert.equal(after.items.length, 10)
  assert.equal(after.makesLeft, 10)

  // 作り直しは、品のシークレットを変えない
  const secret = made.at(-1)!.body
  const again = await send(user, 'make-item', { id: randomUUID(), machineId: set.id, words: 'いす', itemId: secret.id })
  assert.equal(again.body.secret, true)
})

test('AI が答えなかった席は回数が減らず、同じ題材で作り直せる。定番4種があれば審査に出せる', async () => {
  const { user, set } = await draft()
  const { body: slots } = await planSet(user, set.id, themed('[一席混雑]'))
  const made = await Promise.all(slots.map((slot: any) => makeItem(user, set.id, slot)))
  const failed = made.findIndex((r) => r.status !== 200)
  assert.deepEqual(made.filter((r) => r.status !== 200).map((r) => r.body), [{ error: 'make_failed' }])
  let after = await machine(user, set.id)
  assert.deepEqual([after.items.length, after.makesLeft], [slots.length - 1, 20 - slots.length + 1])

  assert.equal((await makeItem(user, set.id, slots[failed])).status, 200)
  after = await machine(user, set.id)
  assert.deepEqual([after.items.length, after.makesLeft], [slots.length, 20 - slots.length])

  const short = await draft()
  const { body: five } = await planSet(short.user, short.set.id, themed(), 5, 0)
  for (const slot of five.slice(0, 4)) await makeItem(short.user, short.set.id, slot)
  await call(short.user, 'submit_set', { machine_id: short.set.id })
})

const results: [mark: string, error: 'words_refused' | 'make_unusable' | 'make_failed'][] = [
  ['[断る]', 'words_refused'],
  ['[refusal]', 'words_refused'],
  ['[max_tokens]', 'make_unusable'],
  ['[定番4]', 'make_unusable'],
  ['[定番9]', 'make_unusable'],
  ['[シークレット3]', 'make_unusable'],
  ['[重なり]', 'make_unusable'],
  ['[空の題材]', 'make_unusable'],
  ['[長い題材]', 'make_unusable'],
  ['[混雑]', 'make_failed'],
  ['[切断]', 'make_failed'],
]

test('題材が決まらなかった回は、答えが返った時だけ数え、テーマも品も残らない', async () => {
  const { user, set } = await draft()
  let left = 20
  for (const [mark, error] of results) {
    const theme = themed(mark)
    assert.deepEqual((await planSet(user, set.id, theme)).body, { error }, mark)
    if (error !== 'make_failed') left--
    const after = await machine(user, set.id)
    assert.deepEqual([after.theme, after.makesLeft, after.items], [null, left, []], mark)
    assert.equal((await asked(theme)).length, 1, mark)
  }
  // 指定と違う数
  assert.deepEqual((await planSet(user, set.id, themed('[定番6]'), 5)).body, { error: 'make_unusable' })
})

test('決まらなかった返事が届かず送り直しても、AI を呼ぶのも数えるのも1回', async () => {
  const { user, set } = await draft()
  for (const [mark, error] of [['[断る]', 'words_refused'], ['[重なり]', 'make_unusable']] as const) {
    const theme = themed(mark)
    const request = { id: randomUUID(), machineId: set.id, theme }
    const first = await send(user, 'plan-set', request)
    assert.deepEqual(first.body, { error }, mark)
    assert.deepEqual(await send(user, 'plan-set', request), first, mark)
    assert.equal((await asked(theme)).length, 1, mark)
  }
  assert.equal((await machine(user, set.id)).makesLeft, 18)
})

test('同時に2回頼んでも AI に届くのは1回で、作っている間は審査に出せず、送り直すと同じ題材', async () => {
  const { user, set } = await draft()
  const theme = themed('[遅い]')
  const both = Promise.all([planSet(user, set.id, theme), planSet(user, set.id, theme)])
  await until(async () => (await asked(theme)).length > 0)
  await rejects(user, 'submit_set', { machine_id: set.id }, 'invalid_set')
  const [made, running] = (await both).sort((a, b) => a.status - b.status)
  assert.equal(made.status, 200)
  assert.deepEqual(running, { status: 409, body: { error: 'make_running' } })
  assert.deepEqual(await planSet(user, set.id, theme), made)
  assert.equal((await asked(theme)).length, 1)
})

test('始められない依頼は、AI を呼ばない', async () => {
  const { user, set } = await draft()
  const theme = themed()
  for (const [words, standard, secret] of [['', 5, 0], ['あ'.repeat(61)], [theme, 4], [theme, 9], [theme, 5, 3], [theme, 5.5]] as const) {
    assert.deepEqual((await planSet(user, set.id, words, standard, secret)).body, { error: 'invalid_set' })
  }
  const filled = await placeSet({ creator: user, status: 'draft' })
  const locked = await placeSet({ creator: user, status: 'pending', standard: 0 })
  for (const target of [filled, locked]) {
    assert.deepEqual((await planSet(user, target.id, theme)).body, { error: 'invalid_set' })
  }
  // 残りが1台分の10回に足りない（20回のうち11回を使った）
  const done_at = new Date().toISOString()
  assert.ifError((await admin.from('makes').insert(Array.from({ length: 11 }, () => ({ id: randomUUID(), set_id: set.id, done_at })))).error)
  assert.deepEqual((await planSet(user, set.id, theme)).body, { error: 'make_limit' })
  assert.equal((await asked(theme)).length, 0)
  assert.equal((await machine(user, set.id)).makesLeft, 9)
})
