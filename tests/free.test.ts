// 見本版の無料の回数。サーバー無しで確かめる
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApi } from '../src/lib/demo/api.ts'
import { ApiError } from '../src/lib/errors.ts'
import { jstDate } from '../src/lib/model.ts'
import { CASES, records } from './free.cases.ts'

const stored = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
} as Storage

const open = () => createApi({} as Parameters<typeof createApi>[0])

test('見本版は、本番用と同じ表の答えを返す', async () => {
  for (const { name, pulls, freeRolls, stamps } of CASES) {
    const capsules = records(jstDate(), pulls).map(({ createdAt, freeOn }, i) => ({
      id: `past-${i}`,
      owner: 'me',
      pulled: true,
      createdAt,
      freeOn,
    }))
    stored.set(
      'kurupon-demo',
      JSON.stringify({ anonymous: true, sets: [], capsules, purchases: [], trades: [], makes: {}, payouts: {} }),
    )
    const me = await open().getMe()
    assert.deepEqual({ freeRolls: me.freeRolls, stamps: me.stamps }, { freeRolls, stamps }, name)
  }
})

test('見本版は、初めての日に3回まで無料で回せる。送り直しは回数を減らさない', async () => {
  stored.clear()
  const app = open()
  const [{ id: machine }] = (await app.listMachines()).filter((m) => m.status === 'live')
  const first = await app.roll('1', machine, 'free')
  assert.deepEqual(await app.roll('1', machine, 'free'), first)
  assert.equal((await app.getMe()).freeRolls, 2)
  await app.roll('2', machine, 'free')
  await app.roll('3', machine, 'free')
  await assert.rejects(app.roll('4', machine, 'free'), (e) => e instanceof ApiError && e.code === 'free_roll_used')
  assert.equal((await app.getMe()).freeRolls, 0)
})
