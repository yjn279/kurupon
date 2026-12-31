// 並んでいる機械が3000台の時の一覧（サーバー）。ほかの試験の一覧と時間が変わるので、npm test とは別に流す
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { anonymousUser, call, execute, listedIds, registeredUser, sql, type User } from './helpers.ts'

const tag = randomUUID().slice(0, 8)
const blocked = (await registeredUser()).id

// 運営の品の設計図を使う。10台ずつ作った日時を同じにして、番号だけで続きが決まる所を作る。
// 番号が3で割れる機械は、ある1人が作った物。2で割れる機械は「ごはんと麺」と「おやつ」
execute(`
  with made as (
    insert into public.sets (creator_id, name, color, capsule_color, shape, status, created_at)
    select case when n % 3 = 0 then '${blocked}'::uuid end, '${tag}-' || n, '#193fff', '#193fff', 'box', 'live',
      timestamptz '2020-01-01' + (n / 10) * interval '1.000001 second'
    from generate_series(1, 3000) n
    returning id, name
  )
  insert into public.items (set_id, position, name, recipe)
  select made.id, 1, 'しな', official.recipe
  from made
  join (
    select recipe, row_number() over (order by id) - 1 as k from public.items
    where set_id::text like '00000000-0000-4000-8000-%'
  ) official on official.k = split_part(made.name, '-', 2)::int % 35
`)
execute(`
  insert into public.set_labels (set_id, label_id)
  select s.id, l from public.sets s, unnest(array[12, 13]) l
  where s.name like '${tag}-%' and split_part(s.name, '-', 2)::int % 2 = 0
`)
// 本番と同じく、表の大きさを分かった上で問い合わせを組み立てさせる
execute('analyze public.sets, public.items, public.set_labels')
after(() => execute(`delete from public.sets where name like '${tag}-%'`))

const ours = new Map(
  sql<{ id: string; n: number }>(
    `select id, split_part(name, '-', 2)::int as n from public.sets where name like '${tag}-%'`,
  ).map(({ id, n }) => [id, Number(n)]),
)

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
  assert.equal(before.total - now.total, 1000)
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
