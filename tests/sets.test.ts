import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  admin,
  execute,
  sql,
  anonymousUser,
  call,
  giveCoins,
  giveItem,
  makeItem,
  placeSet,
  pulledCount,
  race,
  registeredUser,
  rejects,
  type User,
  look,
  lookArgs,
} from './helpers.ts'
import seed from '../src/lib/demo/demo-seed.json' with { type: 'json' }

const coins = async (user: User) => (await call(user, 'my_state')).coins
const setsOf = async (user: User) => {
  const { data, error } = await admin.from('sets').select('id, name, status, note').eq('creator_id', user.id)
  assert.ifError(error)
  return data!
}
const machine = async (user: User, id: string) =>
  (await call<any[]>(user, 'list_machines')).find((m) => m.id === id)
const setStatus = async (id: string, status: string) =>
  assert.ifError((await admin.from('sets').update({ status }).eq('id', id)).error)
const start = async (user: User, name = `せっと${randomUUID().slice(0, 8)}`) => {
  const id = randomUUID()
  await call(user, 'start_set', { id, name, ...lookArgs() })
  return id
}
/** 保存する内容。品は渡した順に並ぶ */
const draftOf = (items: { id: string; name: string; secret: boolean }[], name = 'せっと') => ({
  name,
  ...look(),
  items: items.map(({ id, name, secret }) => ({ id, name, secret })),
})

test('言葉から作った品を並べて送ると審査待ちになる', async () => {
  const user = await registeredUser()
  const id = await start(user, 'あ'.repeat(20))
  assert.deepEqual(await machine(user, id).then((m) => [m.status, m.mine, m.official, m.makesLeft, m.items]), [
    'draft', true, false, 20, [],
  ])

  const items = []
  for (let i = 0; i < 5; i++) items.push(await makeItem(id, user, { recipe: { i } }))
  assert.equal(items[0].words, 'ねるカエル')
  const order = [items[2], items[0], items[1], items[3], { ...items[4], name: 'ひみつ', secret: true }]
  await call(user, 'save_set', { machine_id: id, draft: draftOf(order, 'なおした') })

  const saved = await machine(user, id)
  assert.equal(saved.name, 'なおした')
  assert.equal(saved.makesLeft, 15)
  assert.deepEqual(saved.items.map((i: any) => [i.id, i.name, i.secret]), order.map((i) => [i.id, i.name, i.secret]))

  await call(user, 'submit_set', { machine_id: id })
  assert.equal((await machine(user, id)).status, 'pending')
})

test('並べていない品はそのまま残り、要らない品は消せる', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'draft' })
  const [a, b, c, d] = set.items
  await call(user, 'save_set', { machine_id: set.id, draft: draftOf([d, b]) })
  const ids = async () => (await machine(user, set.id)).items.map((i: any) => i.id)
  assert.deepEqual(await ids(), [d.id, b.id, a.id, c.id])

  await call(user, 'remove_item', { item_id: b.id })
  assert.deepEqual(await ids(), [d.id, a.id, c.id])
  const added = await makeItem(set.id, user)
  assert.deepEqual(await ids(), [d.id, a.id, c.id, added.id])
  await rejects(user, 'remove_item', { item_id: b.id }, 'invalid_set')
})

test('候補に無い色の作りかけは、色を変えずに名前を直せる', async () => {
  const user = await registeredUser()
  const id = randomUUID()
  await call(user, 'start_set', { id, name: 'みずいろ', ...lookArgs('#31caff'), shape: 'ears' })
  await call(user, 'save_set', { machine_id: id, draft: { name: 'なおした', ...look('#31caff'), shape: 'ears', items: [] } })
  const { name, color, capsuleColor, shape } = await machine(user, id)
  assert.deepEqual([name, color, capsuleColor, shape], ['なおした', '#31caff', '#31caff', 'ears'])
})

test('直すと、同じ品の設計図と名前が変わる', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'draft', secret: 1 })
  const target = set.items[4]
  const made = await makeItem(set.id, user, { itemId: target.id, recipe: { next: true } })
  assert.deepEqual([made.id, made.name, made.secret, made.recipe], [target.id, 'カエル', true, { next: true }])
  assert.equal((await machine(user, set.id)).items.length, 5)
})

test('決まりに合わない内容は invalid_set', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'draft' })
  const other = await placeSet({ creator: await registeredUser(), status: 'draft' })
  const good = draftOf(set.items)
  const withItem = (change: object) => ({ ...good, items: [{ ...good.items[0], ...change }, ...good.items.slice(1)] })
  const bad = {
    他人の品: withItem({ id: other.items[0].id }),
    存在しない品: withItem({ id: randomUUID() }),
    品の番号でない値: withItem({ id: 'x' }),
    同じ品が2回: withItem({ id: set.items[1].id }),
    '21字のセット名': { ...good, name: 'あ'.repeat(21) },
    空のセット名: { ...good, name: '' },
    '21字の品名': withItem({ name: 'あ'.repeat(21) }),
    空の品名: withItem({ name: '' }),
    色の形式: { ...good, color: 'red' },
    カプセルの色の形式: { ...good, capsuleColor: 'red' },
    知らない形: { ...good, shape: 'star' },
    形が無い: { ...good, shape: undefined },
    カプセルの色が無い: { ...good, capsuleColor: undefined },
    シークレットの指定なし: withItem({ secret: null }),
    品の並びなし: { ...good, items: null },
  }
  for (const [label, draft] of Object.entries(bad)) {
    const { error } = await user.client.rpc('save_set', { machine_id: set.id, draft })
    assert.equal(error?.message, 'invalid_set', label)
  }
  for (const args of [
    { name: '', ...lookArgs() },
    { name: 'あ'.repeat(21), ...lookArgs() },
    { name: 'よい', ...lookArgs('red') },
    { name: 'よい', ...lookArgs(), capsule_color: 'red' },
    { name: 'よい', ...lookArgs(), shape: 'star' },
  ]) {
    await rejects(user, 'start_set', args, 'invalid_set')
  }
  assert.equal((await setsOf(user)).length, 1)
  assert.equal((await machine(user, set.id)).name, set.name)
})

test('定番4〜8種、シークレット0〜2種でなければ送れない', async () => {
  const user = await registeredUser()
  for (const [standard, secret] of [[3, 0], [9, 0], [4, 3], [0, 0]]) {
    const set = await placeSet({ creator: user, standard, secret, status: 'draft' })
    await rejects(user, 'submit_set', { machine_id: set.id }, 'invalid_set')
  }
  for (const [standard, secret] of [[4, 0], [8, 2]]) {
    const set = await placeSet({ creator: user, standard, secret, status: 'draft' })
    await call(user, 'submit_set', { machine_id: set.id })
  }
})

test('匿名の利用者はセットを作れない', async () => {
  const user = await anonymousUser()
  const id = randomUUID()
  await rejects(user, 'start_set', { name: 'せっと', ...lookArgs() }, 'sign_in_required')
  await rejects(user, 'save_set', { machine_id: id, draft: {} }, 'sign_in_required')
  await rejects(user, 'remove_item', { item_id: id }, 'sign_in_required')
  await rejects(user, 'submit_set', { machine_id: id }, 'sign_in_required')
})

test('G4 1つ目は残高0で始められ、同時に5つ始めても1つだけ', async () => {
  const user = await registeredUser()
  assert.equal((await call(user, 'my_state')).nextSetCoins, 0)
  const args = { name: 'せっと', ...lookArgs() }

  const result = await race(user, Array.from({ length: 5 }, () => ['start_set', args]))
  assert.equal(result.succeeded, 1)
  assert.deepEqual(result.errors, Array(4).fill('not_enough_coins'))
  assert.equal((await call(user, 'my_state')).nextSetCoins, 3)
  await rejects(user, 'start_set', args, 'not_enough_coins')
  assert.equal((await setsOf(user)).length, 1)
})

test('G4 2つ目は残高2では始められず、残高3で同時に5つ始めると成功は1つ。保存と送信では減らない', async () => {
  const user = await registeredUser()
  await start(user)
  const args = { name: 'せっと', ...lookArgs() }
  await giveCoins(user, 2)
  await rejects(user, 'start_set', args, 'not_enough_coins')
  assert.equal(await coins(user), 2)

  await giveCoins(user, 1)
  const result = await race(user, Array.from({ length: 5 }, () => ['start_set', args]))
  assert.equal(result.succeeded, 1)
  assert.deepEqual(result.errors, Array(4).fill('not_enough_coins'))
  assert.equal(await coins(user), 0)
  assert.equal((await setsOf(user)).length, 2)

  const set = await placeSet({ creator: user, status: 'draft' })
  const before = await coins(user)
  await call(user, 'save_set', { machine_id: set.id, draft: draftOf(set.items) })
  await call(user, 'submit_set', { machine_id: set.id })
  assert.equal(await coins(user), before)
})

test('1枚で始めた2つ目があっても残高は1枚分だけ減り、次に始めるのは3枚', async () => {
  const user = await registeredUser()
  await start(user)
  await giveCoins(user, 4)
  const second = await placeSet({ creator: user, status: 'draft' })
  assert.ifError((await admin.from('sets').update({ paid_coins: 1 }).eq('id', second.id)).error)
  assert.equal(await coins(user), 3)

  await start(user)
  assert.equal(await coins(user), 0)
})

test('G4 作り始めると回すを同時に行っても、残高はマイナスにならない', async () => {
  const target = await placeSet({ creator: await registeredUser() })
  for (let attempt = 0; attempt < 5; attempt++) {
    const user = await registeredUser()
    await start(user)
    await giveCoins(user, 3)

    const result = await race(
      user,
      Array.from({ length: 6 }, () => [
        ['start_set', { name: 'せっと', ...lookArgs() }],
        ['roll', { machine_id: target.id, pay: 'coin' }],
      ]).flat() as [string, Record<string, unknown>][],
    )
    // 3枚は、1台の作り始めか、3回の回転に使われる
    const started = (await setsOf(user)).length - 1
    const rolled = await pulledCount(user)
    assert.equal(started * 3 + rolled, 3)
    assert.equal(result.succeeded, started + rolled)
    assert.deepEqual(result.errors, Array(12 - result.succeeded).fill('not_enough_coins'))
    assert.equal(await coins(user), 0)
  }
})

test('G5 戻されたセットは、残高を減らさずに直して送り直せる', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: user, status: 'returned' })
  assert.ifError((await admin.from('sets').update({ note: '名前を直してください' }).eq('id', set.id)).error)
  const listed = await machine(user, set.id)
  assert.equal(listed.note, '名前を直してください')

  const before = await coins(user)
  await makeItem(set.id, user, { itemId: set.items[0].id })
  const added = await makeItem(set.id, user)
  await call(user, 'remove_item', { item_id: set.items[1].id })
  await call(user, 'save_set', { machine_id: set.id, draft: draftOf([added], 'なおした') })
  await call(user, 'submit_set', { machine_id: set.id })
  assert.deepEqual(await setsOf(user), [{ id: set.id, name: 'なおした', status: 'pending', note: null }])
  assert.equal(await coins(user), before)
})

test('G5 直せないセットは、保存も、品の削除も、送信も、作成もできない', async () => {
  const user = await registeredUser()
  const targets = []
  for (const status of ['pending', 'live', 'closed']) targets.push(await placeSet({ creator: user, status }))
  for (const status of ['draft', 'returned']) {
    targets.push(await placeSet({ creator: await registeredUser(), status }))
  }
  const rolled = await placeSet({ creator: user, status: 'returned' })
  await giveItem(await anonymousUser(), rolled.items[0].id)
  targets.push(rolled)

  for (const target of targets) {
    await rejects(user, 'save_set', { machine_id: target.id, draft: draftOf(target.items) }, 'invalid_set')
    await rejects(user, 'remove_item', { item_id: target.items[1].id }, 'invalid_set')
    await rejects(user, 'submit_set', { machine_id: target.id }, 'invalid_set')
    const begun = await admin.rpc('begin_make', { id: randomUUID(), user_id: user.id, machine_id: target.id, words: 'カエル' })
    assert.equal(begun.error?.message, 'invalid_set')
    const { count } = await admin.from('items').select('*', { count: 'exact', head: true }).eq('set_id', target.id)
    assert.equal(count, 4)
  }
})

test('G6 承認前のセットは他人に見えず、承認すると並ぶ', async () => {
  const creator = await registeredUser()
  const viewer = await registeredUser()
  const { id } = await placeSet({ creator, status: 'draft' })
  const visible = async (user: User) => (await machine(user, id)) !== undefined

  for (const status of ['draft', 'pending', 'returned']) {
    await setStatus(id, status)
    assert.equal(await visible(creator), true)
    assert.equal(await visible(viewer), false)
    await rejects(viewer, 'roll', { machine_id: id, pay: 'free' }, 'machine_unavailable')
  }

  await setStatus(id, 'live')
  assert.equal(await visible(viewer), true)
  const listed = await machine(viewer, id)
  assert.deepEqual([listed.makesLeft, listed.note], [null, null])
  await call(viewer, 'roll', { machine_id: id, pay: 'free' })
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

/** 機械に付いているラベルの番号 */
const labelsOn = async (setId: string) => {
  const { data, error } = await admin.from('set_labels').select('label_id').eq('set_id', setId).order('label_id')
  assert.ifError(error)
  return data!.map((row) => row.label_id)
}

test('審査に出すと、品の小分類の多い順（同数はラベルの順）に3つまでが付き、出し直すと数え直す', async () => {
  const user = await registeredUser()
  const id = await start(user)
  const items = []
  for (const label of [20, 9, 9, 13, 12, 12]) items.push(await makeItem(id, user, { label }))
  assert.deepEqual(await labelsOn(id), [])
  await call(user, 'submit_set', { machine_id: id })
  assert.deepEqual(await labelsOn(id), [9, 12, 13])

  // 戻されて、品を直し、消し、足してから出し直す
  await setStatus(id, 'returned')
  await makeItem(id, user, { itemId: items[1].id, label: 27 })
  await call(user, 'remove_item', { item_id: items[2].id })
  await makeItem(id, user, { label: 20 })
  assert.deepEqual(await labelsOn(id), [9, 12, 13])
  await call(user, 'submit_set', { machine_id: id })
  assert.deepEqual(await labelsOn(id), [12, 13, 20])
})

test('小分類の無い品は数えず、同じラベルを複数の機械に付けられる', async () => {
  const user = await registeredUser()
  const sets = [
    await placeSet({ creator: user, status: 'draft' }),
    await placeSet({ creator: user, status: 'draft' }),
  ]
  for (const set of sets) {
    assert.ifError((await admin.from('items').update({ label_id: 25 }).eq('id', set.items[0].id)).error)
    await call(user, 'submit_set', { machine_id: set.id })
    assert.deepEqual(await labelsOn(set.id), [25])
  }
})

test('運営の5台に、見本版と同じラベルが付いている', async () => {
  for (const set of seed.sets.filter(({ creator }) => creator === 'official')) {
    assert.deepEqual(await labelsOn(set.id), [...set.labels!].sort((a, b) => a - b), set.name)
  }
})

test('README の SQL で、ラベルの一覧と付き方を確かめて直せる', async () => {
  const set = await placeSet()
  const tag = randomUUID().slice(0, 8)
  const section = readFileSync('README.md', 'utf8').split('\n### ラベル\n')[1].split('\n### ')[0]
  const statements = [...section.matchAll(/```sql\n([\s\S]*?)```/g)]
    .flatMap((match) => match[1].split(';'))
    .map((statement) => statement.replace(/^--.*$/gm, '').trim())
    .filter(Boolean)
  assert.equal(statements.length, 7)
  const [list, attached, unlabeled, attach, detach, add, rename] = statements
  const run = (statement: string, values: Record<string, string | number> = {}) => {
    const filled = Object.entries(values).reduce((text, [key, value]) => text.replaceAll(key, String(value)), statement)
    return filled.startsWith('select') ? sql<any>(filled) : void execute(filled)
  }
  const onMachine = () => run(attached)!.find((row) => row.id === set.id)?.labels
  const isUnlabeled = () => run(unlabeled)!.some((row) => row.id === set.id)

  assert.ok(run(list)!.some((row) => row.id === 8 && row.parent === 'いきもの' && row.name === '水の生き物'))
  assert.ok(isUnlabeled())
  run(attach, { '<機械の番号>': set.id, '<小分類の番号>': 8 })
  assert.equal(onMachine(), '水の生き物')
  assert.ok(!isUnlabeled())
  run(detach, { '<機械の番号>': set.id, '<小分類の番号>': 8 })
  assert.equal(onMachine(), undefined)

  run(add, { '<大分類の番号>': 1, '<名前>': `足す${tag}` })
  const added = run(list)!.find((row) => row.name === `足す${tag}`)
  assert.equal(added.parent, 'いきもの')
  try {
    run(rename, { '<名前>': `改名${tag}`, '<ラベルの番号>': added.id })
    assert.equal(run(list)!.find((row) => row.id === added.id).name, `改名${tag}`)
  } finally {
    execute(`delete from public.labels where id = ${added.id}`)
  }
})
