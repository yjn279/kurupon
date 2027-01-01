import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anonymousUser, execute, newClient, registeredUser, sql } from './helpers.ts'

const callable = [
  'accept_trade',
  'add_friend',
  'adopt_anonymous',
  'block_creator',
  'block_friend',
  'cancel_purchase',
  'cancel_trade',
  'friend_shelf',
  'get_machine',
  'list_capsules',
  'list_friends',
  'list_machines',
  'list_trades',
  'my_machines',
  'my_profile',
  'my_state',
  'offer_trade',
  'open_capsule',
  'remove_friend',
  'remove_item',
  'report_machine',
  'request_payout',
  'roll',
  'save_set',
  'see_trade',
  'set_nickname',
  'set_want',
  'start_purchase',
  'start_set',
  'submit_set',
]

const relations = () =>
  sql<{ name: string }>(
    `select relname as name from pg_class
     where relnamespace = 'public'::regnamespace and relkind in ('r', 'v', 'm', 'p', 'f')`,
  ).map((r) => r.name)

const functionsFor = (role: string) =>
  sql<{ name: string }>(
    `select proname as name from pg_proc
     where pronamespace = 'public'::regnamespace and has_function_privilege('${role}', oid, 'execute')
     order by proname`,
  ).map((r) => r.name)

test('G10 どの表とビューにも権限が無い', () => {
  const granted = sql(
    `select c.relname, r.role
     from pg_class c, unnest(array['anon', 'authenticated']) as r(role)
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f')
       and (has_table_privilege(r.role, c.oid, 'select, insert, update, delete, truncate, references, trigger')
         or has_any_column_privilege(r.role, c.oid, 'select, insert, update, references'))`,
  )
  assert.deepEqual(granted, [])
})

test('G10 すべての表で RLS が有効', () => {
  const open = sql(
    `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`,
  )
  assert.deepEqual(open, [])
})

test('G10 表とビューの読み書きは、実際の呼び出しでも拒まれる', async () => {
  const clients = [newClient(), (await anonymousUser()).client, (await registeredUser()).client]
  const names = relations()
  const views = new Set(sql<{ name: string }>(`select viewname as name from pg_views where schemaname = 'public'`).map((v) => v.name))
  assert.ok(names.length > 0)
  const columns = new Map(
    sql<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns where table_schema = 'public'`,
    ).map((c) => [c.table_name, c.column_name]),
  )
  for (const client of clients) {
    for (const name of names) {
      const column = columns.get(name)!
      const results = await Promise.all([
        client.from(name).select('*'),
        client.from(name).insert({ [column]: null }),
        client.from(name).update({ [column]: null }).not(column, 'is', null),
        client.from(name).delete().not(column, 'is', null),
      ])
      // 集計のビューへの書き込みは、権限を調べる前に「書けないビュー」(55000) で拒まれる
      const [read, ...writes] = results.map((r) => r.error?.code)
      assert.equal(read, '42501', name)
      for (const code of writes) assert.ok(code === '42501' || (views.has(name) && code === '55000'), name)
    }
  }
})

test('G10 呼べる関数は一覧と一致する', () => {
  assert.deepEqual(functionsFor('authenticated'), callable)
  assert.deepEqual(functionsFor('anon'), [])
})

test('G10 新しい表と関数は自動で公開されない', () => {
  execute('create table public.probe_table (id int generated always as identity)')
  execute('create function public.probe_function() returns int language sql return 1')
  try {
    const [granted] = sql(
      `select has_table_privilege('authenticated', 'public.probe_table', 'select, insert, update, delete') as "table",
              has_function_privilege('authenticated', 'public.probe_function()', 'execute') as "function",
              has_function_privilege('anon', 'public.probe_function()', 'execute') as anonymous`,
    )
    assert.deepEqual(granted, { table: false, function: false, anonymous: false })
  } finally {
    execute('drop table public.probe_table')
    execute('drop function public.probe_function()')
  }
})
