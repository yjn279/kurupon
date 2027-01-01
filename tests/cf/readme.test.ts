// README の「運営の手順」の SQL を、そのまま取り出して流す。最後の試験が、流していない文が無いことを確かめる
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { jstDate } from '../../server/rules.ts'
import { NICKNAME_FIRST, NICKNAME_SECOND, nicknameText } from '../../src/lib/model.ts'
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
const ran = new Set<string>()

/** marker を含むただ1つの文の <…> を置き換えて流し、返った行を返す */
function run(marker: string, values: Record<string, string | number> = {}) {
  const found = statements.filter((statement) => statement.includes(marker))
  assert.equal(found.length, 1, `「${marker}」を含む文は1つ`)
  ran.add(found[0])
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

test('README の SQL で、ラベルの一覧と付き方を確かめて直せる', async () => {
  const set = await placeSet()
  const list = () => run('as machines')
  const onMachine = async () => (await run('group_concat')).find((row) => row.id === set.id)?.labels
  const isUnlabeled = async () => (await run('not exists')).some((row) => row.id === set.id)

  assert.ok((await list()).some((row) => row.id === 8 && row.parent === 'いきもの' && row.name === '水の生き物'))
  assert.ok(await isUnlabeled())
  await run('insert into set_labels', { 機械の番号: set.id, 小分類の番号: 8 })
  assert.equal(await onMachine(), '水の生き物')
  assert.ok(!(await isUnlabeled()))
  await run('delete from set_labels', { 機械の番号: set.id, 小分類の番号: 8 })
  assert.equal(await onMachine(), undefined)

  const [added] = await run('insert into labels', { 大分類の番号: 1, 名前: '足す小分類' })
  assert.deepEqual([added.parent_id, added.name], [1, '足す小分類'])
  assert.equal((await list()).find((row) => row.id === added.id).parent, 'いきもの')
  await run('update labels', { 名前: '改名した小分類', ラベルの番号: added.id })
  assert.equal((await list()).find((row) => row.id === added.id).name, '改名した小分類')
})

test('通報の SQL は、機械ごとの数と、いちばん新しい日時を返す', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  for (const user of [await anonymousUser(), await anonymousUser()])
    await call(user, 'report_machine', { machine_id: set.id })
  const rows = await run('as reports')
  const row = rows.find(({ id }) => id === set.id)
  assert.equal(row.reports, 2)
  assert.match(row.latest, /^\d{4}-\d{2}-\d{2}T/)
})

test('買った人が退会しても、README の確認の問い合わせで返金した人の回転が分かる', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const buyer = await registeredUser()
  await giveCoins(buyer, 2)
  await roll(buyer, set.id)
  await roll(buyer, set.id)
  await sql('UPDATE purchases SET refunded_at = ? WHERE user_id = ?', new Date().toISOString(), buyer.id)
  await leave(buyer)

  assert.deepEqual(await run('as buyer', { '申請者の user_id': creator.id }), [{ buyer: buyer.id, rolls: 2, yen: 80 }])
})

test('申請した人が退会しても、README の振り込み前の確認ができる', async () => {
  const creator = await registeredUser()
  const set = await placeSet({ creator })
  const buyer = await registeredUser()
  await giveCoins(buyer, 1)
  await roll(buyer, set.id)
  await sql('UPDATE purchases SET refunded_at = ? WHERE user_id = ?', new Date().toISOString(), buyer.id)
  await earn(set, 74)
  await call(creator, 'request_payout', { email: 'creator@example.com' })
  await leave(creator)

  const unpaid = (await run('where paid_at is null order')).find((row) => row.user_id === creator.id)
  assert.equal(unpaid.yen, 3000)
  assert.deepEqual(await run('as buyer', { '申請者の user_id': unpaid.user_id }), [
    { buyer: buyer.id, rolls: 1, yen: 40 },
  ])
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

test('数字の SQL は、直近の日を新しい順に返す', async () => {
  const rows = await run('daily_numbers')
  assert.equal(rows[0].day, jstDate(new Date().toISOString()))
  assert.ok(rows.length <= 30)
})

test('「運営の手順」の SQL を、全部流した', () => {
  assert.equal(statements.length, 22)
  assert.deepEqual(statements.filter((statement) => !ran.has(statement)), [])
})
