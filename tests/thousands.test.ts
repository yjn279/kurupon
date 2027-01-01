// 並んでいる機械が3000台の時の一覧（サーバー）と、読んだ行の数
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { anonymousUser, call, listedIds, registeredUser, server, sql, type User } from './helpers.ts'

const tag = randomUUID().slice(0, 8)
const newId = `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
  || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))`
let ours: Map<string, number>

// 運営の品の設計図を使う。10台ずつ作った日時を同じにして、番号だけで続きが決まる所を作る。
// 番号が3で割れる機械は、ある1人が作った物。2で割れる機械は「ごはんと麺」と「おやつ」。
// ファイルの先頭で失敗すると後片付けが走らず workerd が残るので、入れるのは before で行う
before(async () => {
  const blocked = (await registeredUser()).id
  await sql(
    `WITH RECURSIVE made(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM made WHERE n < 3000)
     INSERT INTO sets (id, creator_id, name, color, capsule_color, shape, status, created_at)
     SELECT ${newId}, CASE WHEN n % 3 = 0 THEN ? END, ? || '-' || n, '#193fff', '#193fff', 'box', 'live',
       strftime('%Y-%m-%dT%H:%M:%fZ', 1577836800 + (n / 10) * 1.001, 'unixepoch')
     FROM made`,
    blocked,
    tag,
  )
  await sql(
    `INSERT INTO items (id, set_id, position, name, recipe)
     SELECT ${newId}, s.id, 1, 'しな', official.recipe
     FROM sets s
     JOIN (
       SELECT recipe, row_number() OVER (ORDER BY id) - 1 AS k FROM items
       WHERE set_id GLOB '00000000-0000-4000-8000-*'
     ) official ON official.k = CAST(substr(s.name, 10) AS INTEGER) % 35
     WHERE s.name GLOB ?`,
    `${tag}-*`,
  )
  await sql(
    `INSERT INTO set_labels (set_id, label_id)
     SELECT s.id, l.id FROM sets s JOIN labels l ON l.id IN (12, 13)
     WHERE s.name GLOB ? AND CAST(substr(s.name, 10) AS INTEGER) % 2 = 0`,
    `${tag}-*`,
  )
  const rows = await sql<{ id: string; n: number }>(
    'SELECT id, CAST(substr(name, 10) AS INTEGER) AS n FROM sets WHERE name GLOB ?',
    `${tag}-*`,
  )
  ours = new Map(rows.map(({ id, n }) => [id, n]))
})

/** サーバーが記録した、その関数の呼び出しごとの読んだ行の数 */
const rowsLogged = (rpc: string): number[] =>
  server
    .logs()
    .flatMap((line) => (line.startsWith('{"rpc"') ? [JSON.parse(line)] : []))
    .flatMap((line) => (line.rpc === rpc ? [line.rowsRead] : []))

/** 1回の呼び出しを確かめる。24台以下、300KB以下、1秒以内 */
async function page(user: User, args: object) {
  const started = performance.now()
  const answer = await call(user, 'list_machines', { ...args })
  const took = performance.now() - started
  const bytes = Buffer.byteLength(JSON.stringify(answer))
  assert.ok(answer.machines.length <= 24, `${answer.machines.length}台`)
  assert.ok(bytes <= 300 * 1024, `${bytes}バイト`)
  assert.ok(took < 1000, `${Math.round(took)}ミリ秒`)
  return answer
}

/** 最後まで送って、この試験の機械の番号を出た順に返す */
async function walk(user: User, label?: number) {
  const numbers: number[] = []
  let after = null
  do {
    const answer: any = await page(user, { label, after })
    numbers.push(...answer.machines.flatMap(({ id }: { id: string }) => ours.get(id) ?? []))
    after = answer.next
  } while (after)
  return numbers
}
const all = Array.from({ length: 3000 }, (_, i) => i + 1)
const sorted = (numbers: number[]) => numbers.toSorted((a, b) => a - b)

test('最後まで送ると、3000台が重なりも抜けもなく出る。ラベルで絞っても同じ', async () => {
  assert.equal(ours.size, 3000)
  const user = await anonymousUser()
  assert.deepEqual(sorted(await walk(user)), all)
  const even = all.filter((n) => n % 2 === 0)
  // 大分類「たべもの」と小分類
  for (const label of [2, 12]) assert.deepEqual(sorted(await walk(user, label)), even)
})

test('ブロックした作った人の機械は、3000台の中でも出ず、数にも入らない', async () => {
  const user = await anonymousUser()
  const before = await page(user, {})
  const first = [...ours].find(([, n]) => n % 3 === 0)![0]
  await call(user, 'block_creator', { machine_id: first })
  const now = await page(user, {})
  // 大分類「たべもの」は偶数の機械で、そのうち500台がブロックした人の物
  const food = (answer: any) => answer.labels.find(({ id }: { id: number }) => id === 2).machines
  assert.equal(food(before) - food(now), 500)
  assert.deepEqual(sorted(await walk(user)), all.filter((n) => n % 3 !== 0))
  assert.deepEqual(sorted(await walk(user, 2)), all.filter((n) => n % 2 === 0 && n % 3 !== 0))
  assert.ok((await listedIds(user, 2)).every((id) => (ours.get(id) ?? 1) % 3 !== 0))
})

test('手元の機械は、3000台あっても少ないまま', async () => {
  const user = await anonymousUser()
  const started = performance.now()
  const machines = await call<any[]>(user, 'my_machines')
  console.log(`my_machines ${machines.length}台 ${Math.round(performance.now() - started)}ミリ秒`)
  assert.ok(machines.length <= 25, `${machines.length}台`)
})

async function until(check: () => boolean) {
  for (const deadline = Date.now() + 10_000; !check(); await sleep(20))
    assert.ok(Date.now() < deadline, `10秒待っても、真にならない: ${check}`)
}

test('一覧の返事ごとに読んだ行の数。最初のページは機械の数に比例し、続きは比例しない', async () => {
  const user = await anonymousUser()
  const read = async (rpc: string, args: object = {}) => {
    const logged = rowsLogged(rpc).length
    const answer = await call(user, rpc, args)
    // 記録は、返事より後に届くことがある
    await until(() => rowsLogged(rpc).length > logged)
    const rows = rowsLogged(rpc)[logged]
    console.log(`${rpc} ${JSON.stringify(args)} ${rows}行`)
    return { answer, rows }
  }
  const [{ total }] = await sql<{ total: number }>("SELECT count(*) AS total FROM sets WHERE status = 'live'")
  const first = await read('list_machines')
  const second = await read('list_machines', { after: first.answer.next })
  const labelled = await read('list_machines', { label: 12 })
  await read('list_machines', { label: 12, after: labelled.answer.next })
  // 最後のページは、いちばん古い物の少し手前から
  const [oldest] = await sql<{ id: string; created_at: string }>(
    'SELECT id, created_at FROM sets ORDER BY created_at, id DESC LIMIT 1 OFFSET 30',
  )
  const last = await read('list_machines', {
    after: { at: oldest.created_at.replace('Z', '+00:00'), id: oldest.id },
  })
  await read('my_machines')
  assert.ok(first.rows <= total * 12, `${first.rows}行`)
  for (const { rows } of [second, last]) assert.ok(rows < 1000, `${rows}行`)
})
