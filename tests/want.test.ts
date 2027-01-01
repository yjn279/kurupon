import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wantSender } from '../src/ui/wantSender.ts'

/** 画面と、返事を1つずつ返すサーバー。どちらも、印なしから始める */
function setup() {
  const screen = new Map<string, boolean>()
  const server = new Map<string, boolean>()
  const waiting: ((ok: boolean) => void)[] = []
  const errors: unknown[] = []
  const want = wantSender(
    (itemId, wanted) =>
      new Promise<void>((resolve, reject) =>
        waiting.push((ok) => {
          if (!ok) return reject(new Error('network'))
          server.set(itemId, wanted)
          resolve()
        }),
      ),
    (itemId, wanted) => screen.set(itemId, wanted),
    (error) => errors.push(error),
  )
  /** 送られた順に返事をする。足りなければ成功 */
  async function answer(...oks: boolean[]) {
    await new Promise(setImmediate)
    while (waiting.length) {
      waiting.shift()!(oks.shift() ?? true)
      await new Promise(setImmediate)
    }
  }
  const state = (itemId: string) => ({ screen: screen.get(itemId), server: server.get(itemId) ?? false })
  return { want, answer, state, errors }
}

test('2回押して届かなければ、画面もサーバーも印なし', async () => {
  const { want, answer, state, errors } = setup()
  void want('a', true)
  void want('a', false)
  await answer(false, false)
  assert.deepEqual(state('a'), { screen: false, server: false })
  assert.equal(errors.length, 1)
})

test('何回押して、どの返事が届かなくても、画面とサーバーは同じになる', async () => {
  for (let presses = 1; presses <= 5; presses++) {
    for (let lost = 0; lost < 8; lost++) {
      const { want, answer, state } = setup()
      for (let i = 0; i < presses; i++) void want('a', i % 2 === 0)
      await answer(...[0, 1, 2].map((i) => !(lost & (1 << i))))
      const { screen, server } = state('a')
      assert.equal(screen, server, `${presses}回、失敗 ${lost}`)
      if (!lost) assert.equal(server, presses % 2 === 1)
    }
  }
})

test('届かなかった後に押し直すと届き、品ごとに別々', async () => {
  const { want, answer, state } = setup()
  void want('a', true)
  await answer(false)
  void want('a', true)
  void want('b', true)
  await answer(true, false)
  assert.deepEqual(state('a'), { screen: true, server: true })
  assert.deepEqual(state('b'), { screen: false, server: false })
})
