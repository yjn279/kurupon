import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { execute, placeSet, sql } from './helpers.ts'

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
