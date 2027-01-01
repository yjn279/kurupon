// 並んでいる機械が3000台の時の一覧（サーバー）
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, test } from 'node:test'
import { anonymousUser, call, sql, type User } from './helpers.ts'

const tag = randomUUID().slice(0, 8)
const newId = `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)
  || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))`
let ours: Map<string, number>

// 運営の品の設計図を使う。10台ずつ作った日時を同じにして、番号だけで続きが決まる所を作る。
// 番号が2で割れる機械は「ごはんと麺」と「おやつ」。
// ファイルの先頭で失敗すると後片付けが走らず workerd が残るので、入れるのは before で行う
before(async () => {
  await sql(
    `WITH RECURSIVE made(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM made WHERE n < 3000)
     INSERT INTO sets (id, name, color, capsule_color, shape, status, created_at)
     SELECT ${newId}, ? || '-' || n, '#193fff', '#193fff', 'box', 'live',
       strftime('%Y-%m-%dT%H:%M:%fZ', 1577836800 + (n / 10) * 1.001, 'unixepoch')
     FROM made`,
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
