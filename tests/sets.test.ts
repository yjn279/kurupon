import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  admin, anonymousUser, call, giveCoins, giveItem, newClient, placeSet, race, registeredUser, rejects, uploadPhoto,
  type User,
} from './helpers.ts'

async function draftFor(user: User, { standard = 4, secret = 0, name = `せっと${randomUUID().slice(0, 8)}` } = {}) {
  const photoPath = await uploadPhoto(user.client, user.id)
  return {
    name,
    color: '#22aa88',
    items: Array.from({ length: standard + secret }, (_, i) => ({
      name: `しな${i}`,
      shape: i % 2 ? 'keychain' : 'badge',
      photoPath,
      secret: i >= standard,
    })),
  }
}
const coins = async (user: User) => (await call(user, 'my_state')).coins
const setsOf = async (user: User) => {
  const { data, error } = await admin.from('sets').select('id, name, status, note').eq('creator_id', user.id)
  assert.ifError(error)
  return data!
}
const approve = (id: string, status = 'live') => admin.from('sets').update({ status }).eq('id', id)

test('定番4〜8種、シークレット0〜2種のセットを送ると審査待ちになる', async () => {
  const user = await registeredUser()
  await giveCoins(user, 1)
  await call(user, 'submit_set', { draft: await draftFor(user, { name: 'あ'.repeat(20) }) })
  await call(user, 'submit_set', { draft: await draftFor(user, { standard: 8, secret: 2 }) })
  assert.deepEqual((await setsOf(user)).map((s) => s.status), ['pending', 'pending'])
})

test('決まりに合わないセットは invalid_set', async () => {
  const user = await registeredUser()
  const other = await registeredUser()
  const good = await draftFor(user)
  const withItem = (change: object) => ({ ...good, items: [{ ...good.items[0], ...change }, ...good.items.slice(1)] })
  const bad = {
    他人の写真: withItem({ photoPath: await uploadPhoto(other.client, other.id) }),
    存在しない写真: withItem({ photoPath: `${user.id}/${randomUUID()}.jpg` }),
    写真なし: withItem({ photoPath: null }),
    定番3種: await draftFor(user, { standard: 3 }),
    定番9種: await draftFor(user, { standard: 9 }),
    シークレット3種: await draftFor(user, { secret: 3 }),
    '21字のセット名': { ...good, name: 'あ'.repeat(21) },
    空のセット名: { ...good, name: '' },
    '21字の品名': withItem({ name: 'あ'.repeat(21) }),
    空の品名: withItem({ name: '' }),
    色の形式: { ...good, color: 'red' },
    立体の形: withItem({ shape: 'model' }),
    シークレットの指定なし: withItem({ secret: null }),
    品なし: { ...good, items: null },
  }
  for (const [label, draft] of Object.entries(bad)) {
    const { error } = await user.client.rpc('submit_set', { draft })
    assert.equal(error?.message, 'invalid_set', label)
  }
  assert.deepEqual(await setsOf(user), [])
})

test('匿名の利用者はセットを送れない', async () => {
  await rejects(await anonymousUser(), 'submit_set', { draft: {} }, 'sign_in_required')
})

test('G4 1つ目は残高0で作れ、2つ目はコインが要る', async () => {
  const user = await registeredUser()
  assert.equal((await call(user, 'my_state')).nextSetCoins, 0)
  const draft = await draftFor(user)
  await call(user, 'submit_set', { draft })
  assert.equal((await call(user, 'my_state')).nextSetCoins, 1)
  await rejects(user, 'submit_set', { draft }, 'not_enough_coins')
  assert.equal((await setsOf(user)).length, 1)
})

test('G4 残高1で同時に5つ送ると、成功は1つ', async () => {
  const user = await registeredUser()
  const draft = await draftFor(user)
  await call(user, 'submit_set', { draft })
  await giveCoins(user, 1)

  const result = await race(user, Array.from({ length: 5 }, () => ['submit_set', { draft }]))
  assert.equal(result.succeeded, 1)
  assert.deepEqual(result.errors, Array(4).fill('not_enough_coins'))
  assert.equal(await coins(user), 0)
  assert.equal((await setsOf(user)).length, 2)
})

test('G4 作ると回すを同時に行っても、残高はマイナスにならない', async () => {
  const machine = await placeSet({ creator: await registeredUser() })
  for (let attempt = 0; attempt < 5; attempt++) {
    const user = await registeredUser()
    const draft = await draftFor(user)
    await call(user, 'submit_set', { draft })
    await giveCoins(user, 3)

    const result = await race(
      user,
      Array.from({ length: 6 }, () => [
        ['submit_set', { draft }],
        ['roll', { machine_id: machine.id, pay: 'coin' }],
      ]).flat() as [string, Record<string, unknown>][],
    )
    assert.equal(result.succeeded, 3)
    assert.deepEqual(result.errors, Array(9).fill('not_enough_coins'))
    assert.equal(await coins(user), 0)
  }
})

test('G5 戻されたセットは、残高を減らさずに直して送り直せる', async () => {
  const user = await registeredUser()
  await call(user, 'submit_set', { draft: await draftFor(user) })
  await giveCoins(user, 1)
  await call(user, 'submit_set', { draft: await draftFor(user, { name: 'もどされる' }) })
  const { id } = (await setsOf(user)).find((s) => s.name === 'もどされる')!
  await admin.from('sets').update({ status: 'returned', note: '写真が暗い' }).eq('id', id)

  const listed = (await call<any[]>(user, 'list_machines')).find((m) => m.id === id)
  assert.equal(listed.note, '写真が暗い')
  assert.equal(listed.mine, true)

  const draft = await draftFor(user, { standard: 5, secret: 1, name: 'なおした' })
  await call(user, 'submit_set', { draft, machine_id: id })
  const fixed = (await setsOf(user)).find((s) => s.id === id)!
  assert.deepEqual(fixed, { id, name: 'なおした', status: 'pending', note: null })
  assert.equal((await setsOf(user)).length, 2)
  assert.equal(await coins(user), 0)
  const items = (await call<any[]>(user, 'list_machines')).find((m) => m.id === id).items
  assert.equal(items.length, 6)
})

test('G5 戻されていないセット、他人のセット、回されたセットは直せない', async () => {
  const user = await registeredUser()
  const draft = await draftFor(user)
  const targets = []
  for (const status of ['pending', 'live', 'closed']) targets.push(await placeSet({ creator: user, status }))
  targets.push(await placeSet({ creator: await registeredUser(), status: 'returned' }))
  const rolled = await placeSet({ creator: user, status: 'returned' })
  await giveItem(await anonymousUser(), rolled.items[0].id)
  targets.push(rolled)

  for (const target of targets) {
    await rejects(user, 'submit_set', { draft, machine_id: target.id }, 'invalid_set')
  }
})

test('G6 承認前のセットは他人に見えず、承認すると並ぶ', async () => {
  const creator = await registeredUser()
  const viewer = await registeredUser()
  const draft = await draftFor(creator)
  await call(creator, 'submit_set', { draft })
  const [{ id }] = await setsOf(creator)
  const visible = async (user: User) => (await call<any[]>(user, 'list_machines')).some((m) => m.id === id)

  for (const status of ['pending', 'returned']) {
    await approve(id, status)
    assert.equal(await visible(creator), true)
    assert.equal(await visible(viewer), false)
    await rejects(viewer, 'roll', { machine_id: id, pay: 'free' }, 'machine_unavailable')
    for (const folder of ['', creator.id]) {
      for (const client of [viewer.client, newClient()]) {
        const { data } = await client.storage.from('photos').list(folder)
        assert.deepEqual(data, [])
      }
    }
  }

  await approve(id)
  assert.equal(await visible(viewer), true)
  await call(viewer, 'roll', { machine_id: id, pay: 'free' })
})

test('写真は URL で読めるが、上書き、削除、他人の場所への保存、JPEG 以外はできない', async () => {
  const user = await registeredUser()
  const other = await registeredUser()
  const path = await uploadPhoto(user.client, user.id)
  const bucket = user.client.storage.from('photos')
  const url = bucket.getPublicUrl(path).data.publicUrl
  const original = Buffer.from(await (await fetch(url)).arrayBuffer())
  assert.ok(original.length > 0)

  const jpeg = { contentType: 'image/jpeg' }
  const changed = Buffer.concat([original, Buffer.from([0])])
  assert.ok((await bucket.upload(path, changed, jpeg)).error)
  assert.ok((await bucket.upload(path, changed, { ...jpeg, upsert: true })).error)
  assert.ok((await bucket.update(path, changed, jpeg)).error)
  await bucket.remove([path])
  const current = await fetch(`${url}?after=${randomUUID()}`)
  assert.deepEqual(Buffer.from(await current.arrayBuffer()), original)

  assert.ok((await bucket.upload(`${other.id}/${randomUUID()}.jpg`, original, jpeg)).error)
  assert.ok((await bucket.upload(`${randomUUID()}.jpg`, original, jpeg)).error)
  assert.ok((await bucket.upload(`${user.id}/${randomUUID()}.png`, original, { contentType: 'image/png' })).error)
  assert.ok((await bucket.upload(`${user.id}/${randomUUID()}.jpg`, Buffer.alloc(2 * 1024 * 1024 + 1), jpeg)).error)

  const anonymous = await anonymousUser()
  const denied = await anonymous.client.storage.from('photos').upload(`${anonymous.id}/a.jpg`, original, jpeg)
  assert.ok(denied.error)
})

test('ブロックすると自分の一覧から消え、ほかの人の一覧には残る', async () => {
  const creator = await registeredUser()
  const user = await anonymousUser()
  const other = await anonymousUser()
  const set = await placeSet({ creator })
  const held = await placeSet({ creator })
  await giveItem(user, held.items[0].id)

  await call(user, 'block_creator', { machine_id: set.id })
  await call(user, 'block_creator', { machine_id: set.id })
  const ids = async (who: User) => (await call<any[]>(who, 'list_machines')).map((m) => m.id)
  assert.equal((await ids(user)).includes(set.id), false)
  // カプセルがある機械は残る
  assert.equal((await ids(user)).includes(held.id), true)
  assert.equal((await ids(other)).includes(set.id), true)
})

test('通報は1人1台に1件。運営と自分の機械は通報もブロックもできない', async () => {
  const creator = await registeredUser()
  const user = await anonymousUser()
  const set = await placeSet({ creator })
  await call(user, 'report_machine', { machine_id: set.id })
  await call(user, 'report_machine', { machine_id: set.id })
  const { data } = await admin.from('reports').select('user_id').eq('set_id', set.id)
  assert.deepEqual(data, [{ user_id: user.id }])

  const official = await placeSet()
  const pending = await placeSet({ creator, status: 'pending' })
  for (const fn of ['report_machine', 'block_creator']) {
    await rejects(user, fn, { machine_id: official.id }, 'machine_unavailable')
    await rejects(user, fn, { machine_id: pending.id }, 'machine_unavailable')
    await rejects(creator, fn, { machine_id: set.id }, 'machine_unavailable')
  }
  await admin.from('sets').delete().eq('id', official.id)
})
