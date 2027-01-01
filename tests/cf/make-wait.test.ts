// AI の答えを待つ間の出来事（切断、ほかの依頼、退会、審査）と、AI の側の失敗。AI を呼ぶ回数が上限を超えないこと
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { hold } from '../../scripts/store.ts'
import { startServer } from '../../scripts/workerd.ts'
import {
  aiRequests,
  anonymousUser,
  call,
  deleteAccount,
  insertMakes,
  make,
  placeSet,
  post,
  registeredUser,
  server,
  sql,
  store,
  tokenHash,
  until,
  type User,
} from './helpers.ts'

async function draft(standard = 4) {
  const user = await registeredUser()
  return { user, set: await placeSet({ creator: user, status: 'draft', standard }) }
}
const calls = async () => (await aiRequests()).length
const machine = (user: User, id: string) => call(user, 'get_machine', { machine_id: id })
const bodies = {
  item: (machineId: string) => ({ id: randomUUID(), machineId, words: 'ねるカエル' }),
  plan: (machineId: string) => ({ id: randomUUID(), machineId, theme: 'お風呂' }),
}
const kinds = ['item', 'plan'] as const

/** 依頼を送り、代役に届いた所で止める */
async function waiting(user: User, kind: 'item' | 'plan', body: object) {
  const held = hold('POST /v1/messages')
  const done = make(user, kind, body)
  await held.arrived
  return { done, release: held.release }
}

/** 何も保存していない */
async function untouched(setId: string, items: number) {
  const [row] = await sql(
    'SELECT theme, slots, (SELECT count(*) FROM items WHERE set_id = s.id) AS items FROM sets s WHERE id = ?',
    setId,
  )
  assert.deepEqual(row, { theme: null, slots: null, items })
}

test('答えを待つ間に依頼を切っても結果が保存され、同じ番号の送り直しは AI を呼ばずにそれを返す', async () => {
  for (const kind of kinds) {
    const { user, set } = await draft(kind === 'plan' ? 0 : 4)
    const body = bodies[kind](set.id)
    const before = await calls()
    const held = hold('POST /v1/messages')
    const client = new AbortController()
    const sent = fetch(new URL(`/make/${kind}`, server.url), {
      method: 'POST',
      headers: { Authorization: `Bearer ${user.token}` },
      body: JSON.stringify(body),
      signal: client.signal,
    })
    await held.arrived
    client.abort()
    await assert.rejects(sent, { name: 'AbortError' })
    // 切った後の送り直しは、途中の回
    assert.deepEqual((await make(user, kind, body)).data, { error: 'make_running' }, kind)
    held.release()
    // どの依頼もつながっていなくても、保存まで進む
    await until(async () => {
      const [row] = await sql<{ done: number }>(
        `SELECT (SELECT count(*) FROM makes WHERE set_id = s.id AND done_at IS NULL) = 0
           AND (s.slots IS NOT NULL OR (SELECT count(*) FROM items WHERE set_id = s.id) = 5) AS done
         FROM sets s WHERE s.id = ?`,
        set.id,
      )
      return row.done === 1
    })
    const again = await make(user, kind, body)
    assert.equal(again.status, 200, kind)
    const after = await machine(user, set.id)
    if (kind === 'item') assert.deepEqual([after.items.length, again.data.id, after.makesLeft], [5, after.items[4].id, 19])
    else assert.deepEqual([after.theme, again.data.length, after.makesLeft], ['お風呂', 7, 20])
    assert.equal((await calls()) - before, 1, kind)
  }
})

test('答えを待つ間も、ほかの利用者と本人のほかの依頼に答える', async () => {
  const { user, set } = await draft()
  const making = await waiting(user, 'item', bodies.item(set.id))
  const other = await anonymousUser()
  const live = await placeSet()
  assert.equal((await call(other, 'my_state')).freeRolls, 10)
  await call(other, 'roll', { machine_id: live.id, pay: 'free' })
  assert.equal((await machine(user, set.id)).makesLeft, 19)
  making.release()
  assert.equal((await making.done).status, 200)
})

test('答えを待つ間に退会した利用者の回は、何も保存されない', async () => {
  for (const kind of kinds) {
    const { user, set } = await draft(kind === 'plan' ? 0 : 4)
    const making = await waiting(user, kind, bodies[kind](set.id))
    assert.equal((await deleteAccount(user, `${user.sub}#${kind}`)).status, 200)
    making.release()
    assert.deepEqual(await making.done, { status: 401, data: { error: 'session_lost' } }, kind)
    for (const table of ['sets', 'items', 'makes']) {
      const column = table === 'sets' ? 'id' : 'set_id'
      assert.equal((await sql(`SELECT 1 FROM ${table} WHERE ${column} = ?`, set.id)).length, 0, `${kind} ${table}`)
    }
  }
})

test('題材を決める間に審査へ出た機械と、2分たった回には、題材を保存しない', async () => {
  const submitted = await draft(0)
  const first = await waiting(submitted.user, 'plan', bodies.plan(submitted.set.id))
  await sql("UPDATE sets SET status = 'pending' WHERE id = ?", submitted.set.id)
  first.release()
  assert.deepEqual(await first.done, { status: 502, data: { error: 'make_unusable' } })
  await untouched(submitted.set.id, 0)

  const late = await draft(0)
  const second = await waiting(late.user, 'plan', bodies.plan(late.set.id))
  await sql('UPDATE makes SET created_at = ? WHERE set_id = ?', new Date(Date.now() - 180_000).toISOString(), late.set.id)
  second.release()
  assert.equal((await second.done).status, 500)
  await untouched(late.set.id, 0)
  assert.equal((await machine(late.user, late.set.id)).makesLeft, 20)
})

test('同じ番号を同時に10回送っても、AI に届くのは1回', async () => {
  for (const kind of kinds) {
    const { user, set } = await draft(kind === 'plan' ? 0 : 4)
    const body = bodies[kind](set.id)
    const before = await calls()
    const held = hold('POST /v1/messages')
    let refused = 0
    const sent = Array.from({ length: 10 }, async () => {
      const reply = await make(user, kind, body)
      if (reply.data.error === 'make_running') refused++
      return reply.status
    })
    await until(() => refused === 9)
    held.release()
    assert.deepEqual((await Promise.all(sent)).sort(), [200, ...Array(9).fill(409)], kind)
    assert.equal((await calls()) - before, 1, kind)
  }
})

test('題材決めと品作りを同時に頼んでも、AI に届くのは残りの回数まで', async () => {
  const { user, set } = await draft(0)
  await insertMakes(set.id, 10, { done: true })
  const before = await calls()
  const held = hold('POST /v1/messages')
  const errors: string[] = []
  const send = async (kind: 'item' | 'plan') => {
    const reply = await make(user, kind, bodies[kind](set.id))
    if (reply.status !== 200) errors.push(reply.data.error)
  }
  const planning = send('plan')
  await held.arrived
  // 題材を決める間は、次の題材決めを断る。品作りは、残りの9回まで
  const more = [...Array.from({ length: 4 }, () => send('plan')), ...Array.from({ length: 15 }, () => send('item'))]
  await until(() => errors.length === 10)
  held.release()
  await Promise.all([planning, ...more])
  assert.ok(errors.filter((error) => error === 'make_limit').length >= 6)
  assert.ok(errors.every((error) => error === 'make_limit' || error === 'make_running'))
  assert.equal((await calls()) - before, 10)
  // 決まった題材決めは数えないので、あと1回で使い切る
  assert.equal((await make(user, 'item', bodies.item(set.id))).status, 200)
  assert.deepEqual((await make(user, 'item', bodies.item(set.id))).data, { error: 'make_limit' })
  assert.equal((await calls()) - before, 11)
})

// [無応答] は、サーバーが45秒で打ち切るまで待つ
test('残高切れ、混雑、切断、打ち切りは回数を減らさず、原因がサーバーの記録に残る', async () => {
  const causes = [
    ['[残高切れ]', 'credit balance is too low'],
    ['[混雑]', 'overloaded_error'],
    // 手元では、切れた接続は fetch の失敗になる
    ['[切断]', 'fetch failed'],
    ['[無応答]', 'Request was aborted'],
  ]
  for (const [mark, cause] of causes) {
    const { user, set } = await draft()
    const started = Date.now()
    const reply = await make(user, 'item', { machineId: set.id, words: `カエル${mark}` })
    const elapsed = Date.now() - started
    assert.deepEqual(reply, { status: 502, data: { error: 'make_failed' } }, mark)
    assert.equal((await machine(user, set.id)).makesLeft, 20, mark)
    await until(() => server.logs().join('\n').includes(cause))
    if (mark === '[無応答]') assert.ok(elapsed >= 44_000 && elapsed < 50_000, `${elapsed}ミリ秒`)
  }
  assert.ok(!server.logs().join('\n').includes(store.vars.ANTHROPIC_API_KEY), '記録に鍵が出ています')
})

test('鍵が無ければ、1回分を押さえず、AI を呼ばずに失敗する', async () => {
  const other = await startServer({ vars: { ...store.vars, ANTHROPIC_API_KEY: '' } })
  try {
    const { data } = await post('/auth/anonymous', { url: other.url })
    const [{ user_id }] = await other.sql<{ user_id: string }>(
      'SELECT user_id FROM sessions WHERE token_hash = ?',
      tokenHash(data.token),
    )
    await other.sql('UPDATE users SET apple_sub = ? WHERE id = ?', randomUUID(), user_id)
    const setId = randomUUID()
    await other.sql(
      "INSERT INTO sets (id, creator_id, name, color, capsule_color, shape) VALUES (?, ?, 'せっと', '#ff6644', '#ff6644', 'box')",
      setId,
      user_id,
    )
    const before = await calls()
    for (const kind of kinds) {
      const reply = await post(`/make/${kind}`, { token: data.token, body: bodies[kind](setId), url: other.url })
      assert.equal(reply.status, 500, kind)
    }
    assert.deepEqual(await other.sql('SELECT * FROM makes'), [])
    assert.equal(await calls(), before)
  } finally {
    await other.close()
  }
})
