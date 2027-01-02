// 自分の機械を作り、直し、審査に出すコマンド。使い方は README の「コマンドから作る」。
// サーバーの番地（EXPO_PUBLIC_SERVER_URL）と鍵（MACHINE_KEY）は環境変数か .env から読み、鍵は出力しない
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { isPhoto, PHOTO_MAX } from '../server/recipe/request.ts'
import type { Machine, Me, Slot } from '../src/lib/model.ts'
import { randomLook } from '../src/recipe/looks.ts'

const { EXPO_PUBLIC_SERVER_URL: server, MACHINE_KEY: key } = process.env
if (!server || !key) throw new Error('EXPO_PUBLIC_SERVER_URL と MACHINE_KEY が要ります')

/** サーバーが返した失敗。message はエラー名 */
class Failure extends Error {}

// src/lib の関数は、利用者がいないと匿名で始め直すので、使わない
async function post<Result = void>(path: string, body: object = {}): Promise<Result> {
  const response = await fetch(new URL(path, server), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    // サーバーは AI を待って50秒まで使う
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new Failure('network')
  })
  if (response.ok) return (await response.json()) as Result
  const answer = await response.text()
  // サーバーの失敗（500）の返事は、JSON でない
  throw new Failure(answer.startsWith('{') ? JSON.parse(answer).error : `${response.status}`)
}

function report(error: unknown, words?: string) {
  if (!(error instanceof Failure)) throw error
  console.log(`失敗 ${error.message}${words ? ` 「${words}」` : ''}`)
  process.exitCode = 1
}

const myMachines = async () => (await post<Machine[]>('/rpc/my_machines')).filter(({ mine }) => mine)

/** 自分の機械のうち、番号の機械か、番号の品がある機械 */
async function find(id: string) {
  const found = (await myMachines()).find((machine) => machine.id === id || machine.items.some((item) => item.id === id))
  if (!found) throw new Failure('invalid_set')
  return found
}

function print({ id, name, status, note, makesLeft, items }: Machine) {
  console.log(`機械 ${id} ${name} ${status} 残り${makesLeft}回${note ? ` 理由：${note}` : ''}`)
  for (const item of items) console.log(`  品 ${item.id} ${item.name}${item.secret ? ' シークレット' : ''}`)
}

/** 機械の席ごとに決まる番号。止めた後の続きでも、サーバーは同じ1回と分かる */
const seat = (machineId: string, index: number) =>
  createHash('sha256')
    .update(`${machineId}/${index}`)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    machine: { type: 'string' },
    standard: { type: 'string' },
    secrets: { type: 'string' },
    secret: { type: 'boolean' },
    photo: { type: 'string' },
  },
})

/** テーマから1台を作る。--machine は、その機械の足りない品を作る */
async function create(theme: string) {
  const id = values.machine ?? randomUUID()
  // 返事が届かなくても続けられるように、番号は作る前に出す
  console.log(`機械 ${id}`)
  if (!values.machine) {
    const { color, capsuleColor, shape } = randomLook()
    await post('/rpc/start_set', { id, name: '名前はまだない', color, capsule_color: capsuleColor, shape })
  }
  const count = (value?: string) => (value === undefined ? undefined : Number(value))
  const slots = await post<Slot[]>('/make/plan', {
    id: randomUUID(),
    machineId: id,
    theme,
    standard: count(values.standard),
    secret: count(values.secrets),
  })
  const made = (await find(id)).items
  // 画面と同じく、全部の席を同時に頼む。作れない席があっても、ほかの席は作る
  await Promise.all(
    slots.map(async ({ words, secret }, index) => {
      if (made.some((item) => item.words === words)) return
      await post('/make/item', { id: seat(id, index), machineId: id, words, secret }).catch((error) =>
        report(error, words),
      )
    }),
  )
  print(await find(id))
}

/** 命令ごとの、引数の数と処理 */
const commands: Record<string, [number, (first: string, second: string) => Promise<void>]> = {
  list: [0, async () => (await myMachines()).forEach(print)],
  create: [1, create],
  add: [
    2,
    async (machineId, words) => {
      await post('/make/item', { id: randomUUID(), machineId, words, secret: values.secret, photo })
      print(await find(machineId))
    },
  ],
  edit: [
    2,
    async (itemId, words) => {
      const machineId = (await find(itemId)).id
      await post('/make/item', { id: randomUUID(), machineId, words, itemId, photo })
      print(await find(machineId))
    },
  ],
  remove: [
    1,
    async (itemId) => {
      const machineId = (await find(itemId)).id
      await post('/rpc/remove_item', { item_id: itemId })
      print(await find(machineId))
    },
  ],
  submit: [
    1,
    async (machineId) => {
      await post('/rpc/submit_set', { machine_id: machineId })
      print(await find(machineId))
    },
  ],
}

const [name, ...args] = positionals
const [count, run] = commands[name] ?? []
if (!run || args.length !== count || (values.photo !== undefined && name !== 'add' && name !== 'edit'))
  throw new Error('使い方：list | create <テーマ> | add <機械の番号> <言葉> [--photo <ファイル>] | edit <品の番号> <直し方> [--photo <ファイル>] | remove <品の番号> | submit <機械の番号>')

/** --photo のファイル。送る前に、サーバーと同じ決まりで確かめる */
function readPhoto(path: string) {
  const data = readFileSync(path).toString('base64')
  // base64 の4字は3バイト
  if (!isPhoto(data)) throw new Error(`写真は ${(PHOTO_MAX / 4) * 3} バイトまでの JPEG です：${path}`)
  return data
}
const photo = values.photo === undefined ? undefined : readPhoto(values.photo)

try {
  if ((await post<Me>('/rpc/my_state')).anonymous) throw new Failure('sign_in_required')
  await run(args[0], args[1])
} catch (error) {
  report(error)
}
