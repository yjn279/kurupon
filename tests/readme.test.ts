// README の「運営の手順」の SQL のうち、お金と状態を扱う物を、そのまま取り出して流す
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { NICKNAME_FIRST, NICKNAME_SECOND, nicknameText } from '../src/lib/model.ts'
import {
  anonymousUser,
  call,
  deleteAccount,
  earn,
  giveCoins,
  listedIds,
  placeSet,
  registeredUser,
  rejects,
  sql,
  type User,
} from './helpers.ts'

const section = readFileSync('README.md', 'utf8').split('\n## 運営の手順\n')[1].split('\n## ')[0]
const statements = [...section.matchAll(/```sql\n([\s\S]*?)```/g)]
  .flatMap((match) => match[1].replace(/^--.*$/gm, '').split(';'))
  .map((statement) => statement.trim())
  .filter(Boolean)

/** marker を含むただ1つの文の <…> を置き換えて流し、返った行を返す */
function run(marker: string, values: Record<string, string | number> = {}) {
  const found = statements.filter((statement) => statement.includes(marker))
  assert.equal(found.length, 1, `「${marker}」を含む文は1つ`)
  const filled = Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`<${key}>`, String(value)), found[0])
  assert.doesNotMatch(filled, /<[^<>\n]*[^\x00-\x7f][^<>\n]*>/, '置き換えていない値がある')
  return sql<any>(filled)
}

const roll = (user: User, machine_id: string) => call(user, 'roll', { machine_id, pay: 'coin' })
const leave = async (user: User & { sub: string }) =>
  assert.equal((await deleteAccount(user, `${user.sub}#${randomUUID()}`)).status, 200)

test('審査の SQL で、対象を見て、承認し、理由を書いて戻し、下げられる', async () => {
  const creator = await registeredUser()
  const viewer = await anonymousUser()
  const approved = await placeSet({ creator, status: 'pending' })
  const returned = await placeSet({ creator, status: 'pending' })
  const look = async (id: string) => (await run('note, make_limit', { 機械の番号: id }))[0]
  const seen = { id: approved.id, name: approved.name, status: 'pending', note: null, make_limit: 20 }
  assert.deepEqual(await look(approved.id), seen)

  const approve = () => run("set status = 'live'", { 機械の番号: approved.id })
  assert.deepEqual(await approve(), [{ id: approved.id, name: approved.name, status: 'live' }])
  assert.deepEqual(await approve(), [])
  assert.ok((await listedIds(viewer)).includes(approved.id))

  const back = () => run("status = 'returned'", { 理由: '名前を直してください', 機械の番号: returned.id })
  assert.deepEqual(await back(), [{ id: returned.id, name: returned.name, status: 'returned', make_limit: 25 }])
  assert.deepEqual(await back(), [])
  assert.equal((await look(returned.id)).note, '名前を直してください')

  const close = () => run("set status = 'closed'", { 機械の番号: approved.id })
  assert.deepEqual(await close(), [{ id: approved.id, name: approved.name, status: 'closed' }])
  assert.deepEqual(await close(), [])
  assert.ok(!(await listedIds(viewer)).includes(approved.id))
})

test('申請の後に返金があると、README の手順で振り込む額を直せて、同じ額は二重に引かれない', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const buyer = await registeredUser()
  await giveCoins(buyer, 2)
  await roll(buyer, set.id)
  await roll(buyer, set.id)
  await earn(set, 73)
  const id = randomUUID()
  await call(creator, 'request_payout', { id, email: 'creator@example.com' })
  const refundOne = () =>
    sql(
      'UPDATE purchases SET refunded_at = ? WHERE id = (SELECT id FROM purchases WHERE user_id = ? AND refunded_at IS NULL LIMIT 1)',
      new Date().toISOString(),
      buyer.id,
    )
  const due = async () => (await run('as transfer', { 申請の番号: id }))[0]

  await refundOne()
  assert.equal((await call(creator, 'my_state')).payableYen, -40)
  assert.deepEqual(await due(), { id, yen: 3000, payable: -40, transfer: 2960 })
  const rewrite = () => run('set yen =', { 振り込む額: 2960, 申請の番号: id })
  assert.deepEqual(await rewrite(), [{ id, yen: 2960 }])
  assert.deepEqual(await rewrite(), [])
  assert.equal((await call(creator, 'my_state')).payableYen, 0)
  assert.deepEqual(await due(), { id, yen: 2960, payable: 0, transfer: 2960 })

  // 返金した人が退会すると、その回転が分かる
  const gone = () => run('as gone_player', { 申請の番号: id })
  assert.deepEqual(await gone(), [])
  await leave(buyer)
  assert.deepEqual(await gone(), [{ gone_player: buyer.id, rolls: 2 }])

  // 申請した人が退会しても、確かめられる。足りない額が申請の額以上なら、行を消す
  await leave(creator)
  await refundOne()
  // 返金の後も収益が残る回を消して、足りない額を申請の額にそろえる
  await sql('DELETE FROM capsules WHERE creator_yen = 40 AND pulled_by IS NULL AND item_id = ?', set.items[0].id)
  assert.deepEqual(await due(), { id, yen: 2960, payable: -2960, transfer: 0 })
  assert.deepEqual(await run('delete from payouts', { 申請の番号: id }), [{ id, yen: 2960 }])
})

test('保存期間が過ぎて README の手順でメールを消しても、振り込んだ分はもう一度申請できない', async () => {
  const creator = await registeredUser()
  await earn(await placeSet({ creator }), 75)
  const id = randomUUID()
  await rejects(creator, 'request_payout', { id, email: null }, 'invalid_email')
  await call(creator, 'request_payout', { id, email: 'creator@example.com' })
  const value = { 申請の番号: id }

  // 振り込む前は、メールを消せない
  assert.deepEqual(await run('set email = null', value), [])
  assert.equal((await run('email, created_at, paid_at', value))[0].paid_at, null)
  assert.equal((await run('set paid_at', value))[0].yen, 3000)
  assert.deepEqual(await run('set paid_at', value), [])
  assert.ok(!(await run('where paid_at is null order')).some((row) => row.id === id))
  assert.ok((await run('select id, yen, paid_at', value))[0].paid_at)
  assert.equal((await run('set email = null', value))[0].id, id)

  assert.deepEqual(await sql('SELECT yen, email FROM payouts WHERE id = ?', id), [{ yen: 3000, email: null }])
  assert.equal((await call(creator, 'my_state')).payableYen, 0)
  await rejects(creator, 'request_payout', { email: 'creator@example.com' }, 'payout_too_small')
})

test('呼び名で利用者を探し、渡していないことを見てから、コインを渡せる', async () => {
  const owner = await registeredUser()
  const { nickname } = await call(owner, 'my_profile')
  const find = (name: string) => run('json_extract', { 呼び名: name })
  assert.deepEqual(
    (await find(nicknameText(nickname))).map(({ user_id, registered }) => [user_id, registered]),
    [[owner.id, 1]],
  )
  // SQL の中の言葉の一覧は、アプリの一覧と同じ
  const query = statements.find((statement) => statement.includes('json_extract'))!
  for (const words of [NICKNAME_FIRST, NICKNAME_SECOND]) assert.ok(query.includes(`'${JSON.stringify(words)}'`))

  const value = { 利用者の番号: owner.id }
  const grant = () => run('insert into grants', { ...value, 枚数: 10000, 理由: 'オーナーの口座' })
  assert.deepEqual(await run('from grants where', value), [])
  assert.equal((await grant())[0].coins, 10000)
  assert.equal((await run('from grants where', value)).length, 1)
  assert.equal((await call(owner, 'my_state')).coins, 10000)

  const anonymous = await anonymousUser()
  await assert.rejects(
    run('insert into grants', { 利用者の番号: anonymous.id, 枚数: 1, 理由: '匿名' }),
    /本登録の利用者だけ/,
  )
})
