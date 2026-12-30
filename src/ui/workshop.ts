import { useSyncExternalStore } from 'react'
import { listMachines, makeItem, newId, type ApiError, type Machine } from '@/lib'
import { untilReply } from './reply'

// 言葉から品を作る場所。頼んだ言葉を順番に1つずつ AI に渡し、画面を閉じても続ける。
// 頼んだ事は端末に残し、返事が届かなかった回も、アプリを開き直した後も、結果が分かるまで同じ番号で送り直す

export type Job = {
  /** 送り直しても、同じ1回と分かる番号 */
  id: string
  machineId: string
  words: string
  /** 作り直す品 */
  itemId?: string
  /** 順番待ち、作っている、電波が切れたので送り直している、できた、できなかった */
  state: 'waiting' | 'making' | 'unsure' | 'made' | 'failed'
  /** 渡した時刻と、その直前の残りの回数 */
  sent?: { at: number; left: number }
  /** できた品 */
  made?: string
  /** できなかった訳 */
  failure?: ApiError['code']
}

const KEPT = 'makes'
/** 言葉を AI に送ることへの同意 */
const AGREED = 'words-to-ai'
export const agreed = () => !!localStorage.getItem(AGREED)
export const agree = () => localStorage.setItem(AGREED, 'yes')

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
  const job: Job = { id: newId(), machineId, words, itemId, state: 'waiting' }
  set({ jobs: [...state.jobs, job] })
  void work()
  return job.id
}

/** できなかった頼み事を、同じ番号でもう一度渡す */
export function retry(id: string) {
  set({ jobs: change(id, { state: 'waiting', sent: undefined, failure: undefined }) })
  void work()
}

/** 見終わった頼み事と、順番待ちの頼み事を片付ける */
export const dismiss = (id: string) => set({ jobs: state.jobs.filter((job) => job.id !== id) })

/** 終わっていない頼み事。1つの機械につき、作れる回数を1つずつ押さえている */
export const isOpen = ({ state }: Job) => state === 'waiting' || state === 'making' || state === 'unsure'

/** 言葉から作れる残りの回数。頼んである分を引く */
export function makesLeft(machine: Machine, jobs: Job[]) {
  const open = jobs.filter((job) => job.machineId === machine.id && isOpen(job))
  // サーバーの数には、作っている途中の1回が、もう入っていることがある
  const running = open.find((job) => job.sent)
  return (running?.sent?.left ?? machine.makesLeft!) - open.length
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

async function run({ id, machineId, words, itemId, sent }: Job) {
  const left = state.machines!.find((machine) => machine.id === machineId)!.makesLeft!
  set({ jobs: change(id, { state: 'making', sent: sent ?? { at: Date.now(), left } }) })
  /** 電波が切れたか、まだ作っている途中なら、待って送り直す。片付けられたら、やめる */
  const ask = <Result>(send: () => Promise<Result>) =>
    untilReply(
      () => {
        // 電波が切れていれば、すぐに失敗する
        const reached = setTimeout(() => set({ jobs: change(id, { state: 'making' }) }), 1000)
        return send().finally(() => clearTimeout(reached))
      },
      () => state.jobs.some((job) => job.id === id),
      ({ code }) => code === 'network' || code === 'make_running',
      ({ code }) => set({ jobs: change(id, { state: code === 'network' ? 'unsure' : 'making' }) }),
    )
  const failed = (error: ApiError): Partial<Job> => ({ state: 'failed', failure: error.code })
  const result = await ask(() => makeItem(id, machineId, words, itemId)).then(
    (item): Partial<Job> => ({ state: 'made', made: item?.id }),
    failed,
  )
  // できた品と、断られた回も引いた残りの回数を、結果と一緒に見せる
  try {
    const machines = await ask(listMachines)
    if (machines) set({ machines: mine(machines), jobs: change(id, result) })
  } catch (error) {
    set({ jobs: change(id, failed(error as ApiError)) })
  }
}

/** この端末に残した、前の利用者の頼み事と同意を消す */
export function forgetWorkshop() {
  localStorage.removeItem(AGREED)
  set({ machines: undefined, jobs: [] })
}
