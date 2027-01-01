// 一覧、1台、手元に関わる機械の、返す物と見える決まり（サーバー）
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, test } from 'node:test'
import { anonymousUser, call, giveItem, listedIds, placeSet, registeredUser, rejects, sql, type User } from './helpers.ts'

const machineOf = (user: User, id: string) => call(user, 'get_machine', { machine_id: id })

// このファイルで足したラベルで数える。大分類と、その下の小分類2つ
const tag = randomUUID().slice(0, 8)
const label = async (parent: number | null, name: string) => {
  const [{ id }] = await sql<{ id: number }>(
    'INSERT INTO labels (parent_id, name, position) VALUES (?, ?, 99) RETURNING id',
    parent,
    name,
  )
  return id
}
let big: number, left: number, right: number
// ファイルの先頭で失敗すると後片付けが走らず workerd が残るので、足すのは before で行う
before(async () => {
  big = await label(null, `大${tag}`)
  ;[left, right] = [await label(big, `左${tag}`), await label(big, `右${tag}`)]
})

async function labelled(labels: number[], creator?: User) {
  const set = await placeSet({ creator })
  for (const id of labels) await sql('INSERT INTO set_labels (set_id, label_id) VALUES (?, ?)', set.id, id)
  return set
}
const counts = async (user: User) => {
  const { labels } = await call(user, 'list_machines')
  return [big, left, right].map((id) => labels.find((one: any) => one.id === id)?.machines ?? 0)
}
const mine = async (user: User) => (await call<any[]>(user, 'my_machines')).map((machine) => machine.id)

test('一覧の1台は、名前、色、形、窓の見本の品だけを持つ', async () => {
  const user = await anonymousUser()
  const set = await placeSet({ secret: 1 })
  const page = await call(user, 'list_machines')
  assert.ok(page.machines.length <= 24)
  // ほかの試験が後から24台より多く並べると、後ろのページに回る
  let listed: any
  for (let next = page; !listed; next = await call(user, 'list_machines', { after: next.next })) {
    listed = next.machines.find((machine: any) => machine.id === set.id)
    if (!listed) assert.ok(next.next)
  }
  assert.deepEqual(listed, { id: set.id, name: set.name, color: '#ff6644', capsuleColor: '#ff6644', shape: 'box', sample: { test: 0 } })
  assert.equal(typeof page.total, 'number')
  if (page.next) assert.ok(!('total' in (await call(user, 'list_machines', { after: page.next }))))
})

test('大分類と小分類で絞れて、同じ大分類のラベルを2つ持つ機械は1回だけ出る。ブロックした人の機械は、どちらにも数にも出ない', async () => {
  const user = await anonymousUser()
  const creator = await registeredUser()
  const both = await labelled([left, right])
  const theirs = await labelled([left], creator)
  const held = await labelled([right], creator)
  await giveItem(user, held.items[0].id)
  assert.deepEqual((await listedIds(user, big)).sort(), [both.id, theirs.id, held.id].sort())
  assert.deepEqual((await listedIds(user, left)).sort(), [both.id, theirs.id].sort())
  assert.deepEqual(await counts(user), [3, 2, 2])

  await call(user, 'block_creator', { machine_id: theirs.id })
  for (const id of [big, left, right]) assert.deepEqual(await listedIds(user, id), [both.id])
  assert.deepEqual(await counts(user), [1, 1, 1])
  // カプセルを持つ機械は、絞り込まない一覧と、1台と、手元の機械に残る
  const all = await listedIds(user)
  assert.ok(all.includes(held.id) && !all.includes(theirs.id))
  assert.ok((await machineOf(user, held.id)) && (await mine(user)).includes(held.id))
  assert.equal(await machineOf(user, theirs.id), null)
  assert.ok(!(await mine(user)).includes(theirs.id))
})

test('手元の機械は、新しい24台より古くても、品を持つか「ほしい」を付けると入る。運営の機械がいつも1台入る', async () => {
  const user = await anonymousUser()
  const old = async () => {
    const set = await placeSet()
    await sql('UPDATE sets SET created_at = ? WHERE id = ?', '2001-01-01T00:00:00.000Z', set.id)
    return set
  }
  const [wanted, held, neither] = [await old(), await old(), await old()]
  // 新しい24台が、古い3台より後に並んでいる
  await Promise.all(Array.from({ length: 24 }, () => placeSet()))
  await call(user, 'set_want', { item_id: wanted.items[0].id, wanted: true })
  await giveItem(user, held.items[0].id)

  const machines = await call<any[]>(user, 'my_machines')
  const ids = machines.map((machine) => machine.id)
  assert.ok(ids.includes(wanted.id) && ids.includes(held.id) && !ids.includes(neither.id))
  assert.ok(machines.some((machine) => machine.official && machine.status === 'live'))
  assert.equal(machines.find((machine) => machine.id === held.id).items[0].owned, 1)
  // 一覧の後ろの機械も、1台では中身が全部読める
  assert.equal((await machineOf(user, neither.id)).items.length, 4)
})

test('並んでいないほかの人の機械は、1台でも読めない', async () => {
  const user = await anonymousUser()
  const creator = await registeredUser()
  for (const status of ['draft', 'pending', 'returned', 'closed']) {
    const set = await placeSet({ creator, status })
    assert.equal(await machineOf(user, set.id), null, status)
    assert.ok((await machineOf(creator, set.id)).mine)
    assert.ok((await mine(creator)).includes(set.id))
  }
})

test('無い品に「ほしい」は付けられない', async () => {
  const user = await anonymousUser()
  await rejects(user, 'set_want', { item_id: randomUUID(), wanted: true }, 'machine_unavailable')
  // 外す操作は、無い品でも成功する
  await call(user, 'set_want', { item_id: randomUUID(), wanted: false })
  assert.deepEqual(await sql('SELECT item_id FROM wants WHERE user_id = ?', user.id), [])
})
