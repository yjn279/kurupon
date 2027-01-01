import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { admin, placeSet, registeredUser, sql, type User } from './helpers.ts'

// ほかの試験の記録はきょうに近い日の物だけなので、2001年の日の数字はこの試験の記録だけで決まる
const at = (day: number, time = '12:00:00') => `2001-03-0${day}T${time}+09:00`

test('日ごとの数字が、手計算と一致する', async () => {
  const [a, b, c, sandbox] = await Promise.all(Array.from({ length: 4 }, () => registeredUser()))
  const set = await placeSet({ creator: await registeredUser() })
  const pulls = (user: User, day: number, pay: 'free' | 'coin', time?: string) => ({
    item_id: set.items[0].id,
    owner_id: user.id,
    pulled_by: user.id,
    free_on: pay === 'free' ? at(day).slice(0, 10) : null,
    free_no: pay === 'free' ? 1 : null,
    created_at: at(day, time),
  })
  const capsules = await admin
    .from('capsules')
    .insert([
      // 1日目: a と b が回す。a はコインで2回
      pulls(a, 1, 'free'),
      pulls(a, 1, 'coin'),
      pulls(a, 1, 'coin', '23:59:59'),
      pulls(b, 1, 'free'),
      pulls(sandbox, 1, 'coin'),
      // 2日目: a と c が回す。b は来ない
      pulls(a, 2, 'free', '00:00:00'),
      pulls(c, 2, 'coin'),
      // 3日目: c が回す
      pulls(c, 3, 'free'),
    ])
    .select('id')
  assert.ifError(capsules.error)
  const bought = (user: User, coins: number, day: number, rest: object = {}) => ({
    user_id: user.id,
    coins,
    created_at: at(day, '09:00:00'),
    paid_at: at(day, '09:00:00'),
    ...rest,
  })
  const purchases = await admin.from('purchases').insert([
    bought(a, 10, 1, { refunded_at: null, sandbox: false }),
    // c は1枚を買って2日目に使い、3日目に返金される。残高は -1 になり、0と数える
    bought(c, 1, 2, { refunded_at: at(3), sandbox: false }),
    bought(sandbox, 10, 1, { refunded_at: null, sandbox: true }),
  ])
  assert.ifError(purchases.error)
  const extra = await placeSet({ creator: a, status: 'pending' })
  const draft = await placeSet({ creator: a, status: 'draft' })
  const official = await placeSet()
  // a は2台を作り始め、1日目と2日目にコイン3枚ずつ使う
  for (const [id, day] of [
    [extra.id, 1],
    [draft.id, 2],
    [official.id, 1],
  ] as const) {
    assert.ifError((await admin.from('sets').update({ created_at: at(day) }).eq('id', id)).error)
  }
  assert.ifError((await admin.from('sets').update({ paid_coins: 3 }).in('id', [extra.id, draft.id])).error)
  const trade = await admin
    .from('trades')
    .insert({
      id: randomUUID(),
      capsule_id: capsules.data![0].id,
      want_item_id: set.items[1].id,
      offered_by: a.id,
      accepted_by: b.id,
      completed_at: at(2),
    })
    .select('id')
    .single()
  assert.ifError(trade.error)

  try {
    // 退会しても、過去の日の数字は変わらない
    assert.ifError((await admin.auth.admin.deleteUser(b.id)).error)
    const rows = sql(
      `select day::text, rollers, returned, payers, paid_rolls, sets_created, trades_completed, unused_coins
       from public.daily_numbers where day between '2001-03-01' and '2001-03-04' order by day`,
    )
    const row = (day: string, values: number[]) => {
      const [rollers, returned, payers, paid_rolls, sets_created, trades_completed, unused_coins] = values
      return { day, rollers, returned, payers, paid_rolls, sets_created, trades_completed, unused_coins }
    }
    assert.deepEqual(rows, [
      row('2001-03-01', [2, 1, 1, 2, 1, 0, 5]),
      row('2001-03-02', [2, 1, 1, 1, 0, 1, 2]),
      row('2001-03-03', [1, 0, 0, 0, 0, 0, 2]),
      row('2001-03-04', [0, 0, 0, 0, 0, 0, 2]),
    ])
    const [{ last }] = sql<{ last: boolean }>(
      'select max(day) = public.jst_date(now()) as last from public.daily_numbers',
    )
    assert.equal(last, true)
  } finally {
    // 過去の日付の記録を残すと、次の実行の数字に混ざる
    await admin.from('trades').delete().eq('id', trade.data!.id)
    await admin
      .from('capsules')
      .delete()
      .in('id', capsules.data!.map((row) => row.id))
    for (const user of [a, b, c, sandbox]) {
      await admin.from('purchases').delete().eq('user_id', user.id)
    }
    await admin.from('sets').delete().in('id', [extra.id, draft.id, official.id])
  }
})
