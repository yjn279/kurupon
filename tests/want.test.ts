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

test('2回押して送れなければ、画面もサーバーも印なし', async () => {
  const { want, answer, state, errors } = setup()
  void want('a', true)
  void want('a', false)
  await answer(false, false)
  assert.deepEqual(state('a'), { screen: false, server: false })
  assert.equal(errors.length, 1)
})
