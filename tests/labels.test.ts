// ラベルの一覧と、付け方のうちサーバー無しで確かめられる所
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LABELS, labelsOf } from '../src/lib/demo/labels.ts'
import seed from '../src/lib/demo/demo-seed.json' with { type: 'json' }

const migration = readFileSync('supabase/migrations/20261229000012_labels.sql', 'utf8')

test('ラベルは大分類7、小分類23の2階層で、サーバーの移行と見本版で同じ', () => {
  const server = [...migration.matchAll(/^ {2}\((\d+), (null|\d+), \d+, '(.+)'\)[,;]$/gm)].map(([, id, parent, name]) => ({
    id: Number(id),
    parent: parent === 'null' ? null : Number(parent),
    name,
  }))
  assert.deepEqual(
    LABELS.map(({ id, parent, name }) => ({ id, parent, name })),
    server,
  )
  const big = LABELS.filter(({ parent }) => parent === null)
  const small = LABELS.filter(({ parent }) => parent !== null)
  assert.deepEqual([big.length, small.length], [7, 23])
  assert.ok(small.every(({ parent, words }) => big.some(({ id }) => id === parent) && words!.length > 0))
})

test('運営の5台に、サーバーと見本版で同じラベルが付く', () => {
  const server = [...migration.matchAll(/^ {2}\('([0-9a-f-]{36})', (\d+)\)[,;]$/gm)].map(([, set, label]) => `${set} ${label}`)
  const official = seed.sets.filter(({ creator }) => creator === 'official')
  assert.equal(official.length, 5)
  const demo = official.flatMap((set) => labelsOf(set).map((label) => `${set.id} ${label}`))
  assert.deepEqual(demo.sort(), server.sort())
})

const names = (ids: number[]) => ids.map((id) => LABELS.find((label) => label.id === id)!.name)
const machine = (name: string, ...words: string[]) => ({
  name,
  items: words.map((said) => ({ name: '見本の品1', words: said })),
})

test('見本版は、言葉に当たる小分類を多い順に3つまで付け、同数はラベルの順', () => {
  assert.deepEqual(names(labelsOf(machine('せっと', 'ねるねこ', 'ラッパ', '走るねこ'))), ['陸の動物', '楽器'])
  // 機械の名前も数える
  assert.deepEqual(names(labelsOf(machine('ねこの台'))), ['陸の動物'])
  assert.deepEqual(names(labelsOf(machine('せっと', '扇風機', 'ねこ', '電車', 'ひまわり'))), ['陸の動物', '家電', '電車'])
})

test('見本版は、言葉に当たらなければ付けない', () => {
  assert.deepEqual(labelsOf(machine('せっと', 'ふしぎななにか')), [])
})

test('同じラベルが、複数の機械に付く', () => {
  const [a, b] = [machine('あ', 'ねこ'), machine('い', '白いねこ')].map(labelsOf)
  assert.deepEqual(a, b)
  assert.ok(a.length)
})
