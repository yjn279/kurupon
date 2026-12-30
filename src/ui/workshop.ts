import { useSyncExternalStore } from 'react'
import { ApiError, listMachines, makeItem, newId, type Machine } from '@/lib'

// 言葉から品を作る場所。頼んだ言葉を順番に1つずつ AI に渡し、画面を閉じても続ける。
// 頼んだ事は端末に残し、返事が届かなかった回も、アプリを開き直した後も、できたかどうかをサーバーで確かめる

export type Job = {
  id: string
  machineId: string
  words: string
  /** 作り直す品 */
  itemId?: string
  /** 順番待ち、作っている、電波が切れたので確かめている、できた、できなかった */
  state: 'waiting' | 'making' | 'unsure' | 'made' | 'failed'
  /** 頼む直前の、時刻、残りの回数、あった品の番号、作り直す品の設計図 */
  before?: { at: number; left: number; ids: string[]; recipe?: string }
  /** できた品 */
  made?: string
  /** できなかった訳 */
  failure?: ApiError['code']
}

/** サーバーは50秒以内に答える。この時間を過ぎて品が無ければ、できなかった */
const LIMIT = 60_000
/** 確かめる間隔 */
const INTERVAL = 3_000

const KEPT = 'makes'

let state: { machines?: Machine[]; jobs: Job[] } = { jobs: JSON.parse(localStorage.getItem(KEPT) ?? '[]') }
const listeners = new Set<() => void>()

function set(next: Partial<typeof state>) {
  state = { ...state, ...next }
  if (next.jobs) localStorage.setItem(KEPT, JSON.stringify(next.jobs))
  listeners.forEach((listener) => listener())
}
const change = (id: string, next: Partial<Job>) => state.jobs.map((job) => (job.id === id ? { ...job, ...next } : job))

/** 自分の機械と、頼んである事 */
export const useWorkshop = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state,
  )

const mine = (machines: Machine[]) => machines.filter((machine) => machine.mine)

/** 自分の機械を取り直し、途中の頼み事があれば続ける */
export async function loadWorkshop() {
  const machines = mine(await listMachines())
  // 機械か品がもう無い頼み事は、片付ける
  const jobs = state.jobs.filter(({ machineId, made, state }) => {
    const machine = machines.find(({ id }) => id === machineId)
    return machine && (state !== 'made' || machine.items.some(({ id }) => id === made))
  })
  set({ machines, jobs })
  void work()
  return machines
}

/** 言葉を渡す。頼み事の番号を返す */
export function order(machineId: string, words: string, itemId?: string) {
  const job: Job = { id: String(Date.now()), machineId, words, itemId, state: 'waiting' }
  set({ jobs: [...state.jobs, job] })
  void work()
  return job.id
}

/** 見終わった頼み事と、順番待ちの頼み事を片付ける */
export const dismiss = (id: string) => set({ jobs: state.jobs.filter((job) => job.id !== id) })

/** 終わっていない頼み事。1つの機械につき、作れる回数を1つずつ押さえている */
export const isOpen = ({ state }: Job) => state === 'waiting' || state === 'making' || state === 'unsure'

/** 言葉から作れる残りの回数。頼んである分を引く */
export function makesLeft(machine: Machine, jobs: Job[]) {
  const open = jobs.filter((job) => job.machineId === machine.id && isOpen(job))
  const running = open.find((job) => job.before)
  return (running?.before?.left ?? machine.makesLeft!) - open.length
}

let working = false
async function work() {
  if (working) return
  working = true
  try {
    for (let job; (job = state.jobs.find(isOpen));) await run(job)
  } finally {
    working = false
  }
}

async function run(job: Job) {
  const { id } = job
  try {
    const made = job.before ? await settle(job, job.before) : await send(job)
    if (made) set({ machines: await fresh(id), jobs: change(id, { state: 'made', made }) })
  } catch (error) {
    const fail = ({ code }: ApiError, now?: Machine[]) =>
      set({ machines: now ?? state.machines, jobs: change(id, { state: 'failed', failure: code }) })
    const failure = error as ApiError
    if (failure.code === 'network') return fail(failure)
    // 断られた回も1回に数えるので、残りを取り直してから伝える
    await fresh(id).then((now) => fail(failure, now), fail)
  }
}

/** AI に渡して、できた品の番号を返す。待つ間に片付けられた頼み事は、渡さない */
async function send({ id, machineId, words, itemId }: Job) {
  const machine = mine(await listMachines()).find((one) => one.id === machineId)
  if (!state.jobs.some((job) => job.id === id)) return
  if (!machine) return dismiss(id)
  const before = {
    at: Date.now(),
    left: machine.makesLeft!,
    ids: machine.items.map((item) => item.id),
    recipe: recipeOf(machine, itemId),
  }
  set({ jobs: change(id, { state: 'making', before }) })
  try {
    return (await makeItem(newId(), machineId, words, itemId)).id
  } catch (error) {
    if ((error as ApiError).code !== 'network') throw error
    set({ jobs: change(id, { state: 'unsure' }) })
    return settle({ id, machineId, words, itemId, state: 'unsure' }, before)
  }
}

const recipeOf = (machine: Machine, itemId?: string) => {
  const item = machine.items.find(({ id }) => id === itemId)
  return item && JSON.stringify(item.recipe)
}

const rest = () => new Promise((resolve) => setTimeout(resolve, INTERVAL))

/** 自分の機械を取り直す。電波が切れている間は、つながるまで待つ */
async function fresh(id: string): Promise<Machine[]> {
  try {
    return mine(await listMachines())
  } catch (error) {
    if ((error as ApiError).code !== 'network') throw error
  }
  set({ jobs: change(id, { state: 'unsure' }) })
  await rest()
  return fresh(id)
}

/**
 * 電波が切れた回の結果を、サーバーにある品で決める。もう一度は頼まない。
 * 残りの回数は、ほかの端末で作った分でも変わるので、判断に使わない
 */
async function settle({ id, machineId, itemId }: Job, before: NonNullable<Job['before']>) {
  while (state.jobs.some((job) => job.id === id)) {
    const machine = (await fresh(id)).find((one) => one.id === machineId)
    if (!machine) return dismiss(id)
    const made = itemId
      ? recipeOf(machine, itemId) !== before.recipe && itemId
      : machine.items.find((item) => !before.ids.includes(item.id))?.id
    if (made) return made
    if (Date.now() - before.at > LIMIT) throw new ApiError('network')
    await rest()
  }
}
