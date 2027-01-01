import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import {
  anonymousUser,
  call,
  giveCoins,
  giveItem,
  placeSet,
  race,
  registeredUser,
  rejects,
  sql,
  type PlacedSet,
  type User,
} from './helpers.ts'
import { draw, jstDate } from '../../server/rules.ts'
import { CASES, records } from '../free.cases.ts'

const times = <T>(n: number, value: T): T[] => Array.from({ length: n }, () => value)
const me = (user: User) => call(user, 'my_state')
const machine = (user: User, id: string) => call(user, 'get_machine', { machine_id: id })
const pulledCount = async (user: User) =>
  (await sql<{ count: number }>('SELECT count(*) AS count FROM capsules WHERE pulled_by = ?', user.id))[0].count

test('同時に20回呼んでも、無料は初めての日の10回だけ。機械を変えても同じ', async () => {
  const user = await anonymousUser()
  const creator = await registeredUser()
  const [a, b] = [await placeSet({ creator }), await placeSet({ creator })]
  assert.equal((await me(user)).freeRolls, 10)

  const calls = [a, b].flatMap((set) => times(10, ['roll', { machine_id: set.id, pay: 'free' }] as [string, object]))
  const result = await race(user, calls as [string, Record<string, unknown>][])
  assert.equal(result.succeeded, 10)
  assert.deepEqual(result.errors, times(10, 'free_roll_used'))
  assert.equal(await pulledCount(user), 10)
  assert.equal((await me(user)).freeRolls, 0)
})

test('回した記録から、あと回数とたまった日数が決まる', async () => {
  const user = await anonymousUser()
  const set = await placeSet({ creator: await registeredUser() })
  const today = jstDate(new Date().toISOString())

  for (const { name, pulls, freeRolls, stamps } of CASES) {
    await sql('DELETE FROM capsules WHERE pulled_by = ?', user.id)
    for (const { createdAt, freeOn, freeNo } of records(today, pulls))
      await sql(
        `INSERT INTO capsules (id, item_id, owner_id, pulled_by, created_at, free_on, free_no)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(),
        set.items[0].id,
        user.id,
        user.id,
        new Date(createdAt).toISOString(),
        freeOn,
        freeNo,
      )
    const state = await me(user)
    assert.deepEqual({ freeRolls: state.freeRolls, stamps: state.stamps }, { freeRolls, stamps }, name)

    // roll も同じ回数で判定する
    const args = { machine_id: set.id, pay: 'free' }
    if (!freeRolls) {
      await rejects(user, 'roll', args, 'free_roll_used')
      continue
    }
    const capsule = await call(user, 'roll', args)
    const [row] = await sql<{ free_on: string }>('SELECT free_on FROM capsules WHERE id = ?', capsule.id)
    assert.equal(row.free_on, today, name)
    assert.equal((await me(user)).freeRolls, freeRolls - 1, name)
  }
  // 無料の回は残高に関係しない
  assert.equal((await me(user)).coins, 0)
})

test('G1 日本時間の0時で日付が分かれる', async () => {
  const [before, after] = ['2026-03-31T23:59:59+09:00', '2026-04-01T00:00:00+09:00'].map((at) => new Date(at).toISOString())
  // 回数を数える SQL の日付と、サーバーの jstDate
  const [dates] = await sql("SELECT date(?, '+9 hours') AS before, date(?, '+9 hours') AS after", before, after)
  const expected = { before: '2026-03-31', after: '2026-04-01' }
  assert.deepEqual([dates, { before: jstDate(before), after: jstDate(after) }], [expected, expected])
})

test('G2 残高が0と-1では回せず、カプセルは増えない', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: await registeredUser() })
  const coin = { machine_id: set.id, pay: 'coin' }

  await rejects(user, 'roll', coin, 'not_enough_coins')
  assert.equal(await pulledCount(user), 0)

  // 使った後の返金で -1 になる
  await giveCoins(user, 1)
  await call(user, 'roll', coin)
  await sql('UPDATE purchases SET refunded_at = ? WHERE user_id = ?', new Date().toISOString(), user.id)
  assert.equal((await me(user)).coins, -1)
  await rejects(user, 'roll', coin, 'not_enough_coins')
  assert.equal(await pulledCount(user), 1)
})

test('G3 残高5で同時に20回呼ぶと、成功は5回', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: await registeredUser() })
  await giveCoins(user, 5)

  const result = await race(user, times(20, ['roll', { machine_id: set.id, pay: 'coin' }]))
  assert.equal(result.succeeded, 5)
  assert.deepEqual(result.errors, times(15, 'not_enough_coins'))
  assert.equal(await pulledCount(user), 5)
  assert.equal((await me(user)).coins, 0)
})

test('並んでいない機械は回せない', async () => {
  const creator = await registeredUser()
  for (const status of ['pending', 'returned', 'closed']) {
    const set = await placeSet({ creator, status })
    await rejects(creator, 'roll', { machine_id: set.id, pay: 'free' }, 'machine_unavailable')
  }
  await rejects(creator, 'roll', { machine_id: randomUUID(), pay: 'free' }, 'machine_unavailable')
  assert.equal(await pulledCount(creator), 0)
})

test('匿名の利用者はコインで回せない', async () => {
  const set = await placeSet({ creator: await registeredUser() })
  await rejects(await anonymousUser(), 'roll', { machine_id: set.id, pay: 'coin' }, 'sign_in_required')
})

/** 当たった品を示す番号と名前が、応答の全文に無いことを確かめる */
function assertHidden(response: unknown, items: PlacedSet['items']) {
  const text = JSON.stringify(response)
  for (const item of items) {
    assert.ok(!text.includes(item.id), `番号が含まれる: ${text}`)
    assert.ok(!text.includes(item.name), `名前が含まれる: ${text}`)
  }
}

test('G7 開けるまで、どの応答からも中身が分からない', async () => {
  const user = await registeredUser()
  const set = await placeSet({ creator: await registeredUser(), standard: 4, secret: 1 })
  await giveCoins(user, 1)
  const before = await machine(user, set.id)

  const free = await call(user, 'roll', { machine_id: set.id, pay: 'free' })
  const coin = await call(user, 'roll', { machine_id: set.id, pay: 'coin' })
  assertHidden([free, coin], set.items)
  assertHidden(await call(user, 'list_capsules'), set.items)
  assertHidden(await me(user), set.items)
  // 品の一覧は、回す前と何も変わらない
  assert.deepEqual(await machine(user, set.id), before)

  const item = await call(user, 'open_capsule', { capsule_id: free.id })
  assert.ok(set.items.some((i) => i.id === item.id && i.name === item.name))
  assert.equal(item.owned >= 1, true)
  assert.deepEqual(await call(user, 'open_capsule', { capsule_id: free.id }), item)
  assert.deepEqual((await call<any[]>(user, 'list_capsules')).map((c) => c.id), [coin.id])
  await rejects(await registeredUser(), 'open_capsule', { capsule_id: coin.id }, 'not_owned')
})

test('G7・G8 持っていないシークレットは名前を返さず、言葉は作った本人にだけ返す', async () => {
  const creator = await registeredUser()
  const user = await anonymousUser()
  const set = await placeSet({ creator, standard: 4, secret: 2 })
  const [first, second] = set.items.filter((i) => i.secret)
  const capsule = await giveItem(user, first.id, { opened: false })

  const hidden = async () => {
    const responses = [await call(user, 'my_machines'), await call(user, 'list_capsules'), await me(user)]
    const text = JSON.stringify(responses)
    assert.ok(!text.includes(first.name) && !text.includes(second.name))
    for (const item of (await machine(user, set.id)).items.filter((i: any) => i.secret)) {
      assert.equal(item.name, null)
      assert.notEqual(item.recipe, null)
    }
    for (const item of (await machine(user, set.id)).items) assert.equal(item.words, null)
  }
  await hidden()

  // 作った本人には入る
  for (const item of (await machine(creator, set.id)).items) {
    assert.notEqual(item.name, null)
    assert.notEqual(item.words, null)
  }

  // 開けて持つと、持っている物だけ入る
  const opened = await call(user, 'open_capsule', { capsule_id: capsule })
  assert.equal(opened.name, first.name)
  assert.equal(opened.words, null)
  const items = (await machine(user, set.id)).items
  assert.equal(items.find((i: any) => i.id === first.id).name, first.name)
  assert.equal(items.find((i: any) => i.id === second.id).name, null)
})

test('品の一覧は定番、シークレットの順で、持っている数を返す', async () => {
  const user = await anonymousUser()
  const set = await placeSet({ standard: 4, secret: 1 })
  await giveItem(user, set.items[1].id)
  await giveItem(user, set.items[1].id)

  const listed = await machine(user, set.id)
  assert.equal(listed.official, true)
  assert.equal(listed.mine, false)
  assert.deepEqual(listed.items.map((i: any) => i.secret), [false, false, false, false, true])
  assert.equal(listed.items.find((i: any) => i.id === set.items[1].id).owned, 2)
  // 運営のシークレットは、影を描くための設計図を返し、名前は返さない
  assert.equal(listed.items[4].name, null)
  assert.deepEqual(listed.items[4].recipe, { test: 4 })

  await sql('DELETE FROM capsules WHERE owner_id = ?', user.id)
  await sql('DELETE FROM sets WHERE id = ?', set.id)
})

test('G9 割合の合計は1、シークレットは3%で、抽選は表示どおり', async () => {
  const viewer = await anonymousUser()
  const creator = await registeredUser()
  const sets = [
    await placeSet({ standard: 6, secret: 1 }),
    await placeSet({ creator, standard: 8, secret: 2 }),
    await placeSet({ creator, standard: 4 }),
  ]
  for (const [index, set] of sets.entries()) {
    const items: any[] = (await machine(viewer, set.id)).items
    assert.ok(Math.abs(items.reduce((sum, i) => sum + i.rate, 0) - 1) < 1e-9)
    for (const item of items.filter((i) => i.secret)) assert.equal(item.rate, 0.03)
    if (index === 2) continue // 4種は1ポイントの幅が偶然のぶれに近いので、割合の合計だけを見る

    // roll が使う抽選を、そのまま2万回実行する
    const rows = (await sql<{ id: string; secret: number }>('SELECT id, secret FROM items WHERE set_id = ?', set.id)).map(
      (row) => ({ id: row.id, secret: Boolean(row.secret) }),
    )
    const drawn = new Map<string, number>()
    for (let i = 0; i < 20000; i++) {
      const { id } = draw(rows)
      drawn.set(id, (drawn.get(id) ?? 0) + 1)
    }
    const draws = [...drawn].map(([item, count]) => ({ item, count }))
    assert.equal(draws.reduce((sum, d) => sum + d.count, 0), 20000)
    for (const item of items) {
      const share = (draws.find((d) => d.item === item.id)?.count ?? 0) / 20000
      assert.ok(Math.abs(share - item.rate) <= 0.01, `表示 ${item.rate} に対して ${share}`)
    }
  }
  await sql('DELETE FROM sets WHERE id = ?', sets[0].id)
})

test('退会した人の機械は、品を持つ人にだけ出て、運営の機械にも自分の機械にもならない', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const holder = await registeredUser()
  await giveItem(holder, set.items[0].id)
  // 退会が残す形。機械は下がり、作った人の番号だけが残る
  await sql("UPDATE sets SET status = 'closed' WHERE creator_id = ?", creator.id)
  await sql('DELETE FROM users WHERE id = ?', creator.id)

  const listed = await machine(holder, set.id)
  assert.deepEqual([listed.status, listed.official, listed.mine], ['closed', false, false])
  assert.equal(await machine(await anonymousUser(), set.id), null)
  for (const fn of ['report_machine', 'block_creator']) {
    await rejects(holder, fn, { machine_id: set.id }, 'machine_unavailable')
  }
})
