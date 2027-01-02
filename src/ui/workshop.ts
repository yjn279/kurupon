import { useSyncExternalStore } from 'react'
import { makeItem, myMachines, newId, planSet, type ApiError, type Machine } from '@/lib'
import { untilReply } from './reply'

// 言葉やテーマから品を作る場所。頼んだ事はすぐに全部を AI に渡し、画面を閉じても続ける。
// テーマは、まず席ごとの題材に分けて、題材ごとの頼み事に置きかえる。
// 頼んだ事は端末に残し、返事が届かなかった回も、アプリを開き直した後も、結果が分かるまで同じ番号で送り直す

export type Job = {
  /** 送り直しても、同じ1回と分かる番号 */
  id: string
  machineId: string
  /** 品の言葉。直す時は直し方、題材決めではテーマ */
  words: string
  /** 直す品 */
  itemId?: string
  /** 題材決め。省いた個数は、おまかせ */
  plan?: { standard?: number; secret?: number }
  /** テーマから決まった席。できた品は、そのまま並びに出す */
  batch?: boolean
  /** 足す品を、シークレットにする */
  secret?: boolean
  /** 手がかりに添えた写真（base64 の JPEG）。品ができたら消す */
  photo?: string
  /** 作っている、電波が切れたので送り直している、できた、できなかった */
  state: 'making' | 'unsure' | 'made' | 'failed'
  /** 渡した時刻と、その時に押さえる前だった残りの回数 */
  sent?: { at: number; left: number }
  /** できた品 */
  made?: string
  /** できなかった訳 */
  failure?: ApiError['code']
}

const KEPT = 'makes'
/** 言葉、機械の名前、直す品、添えた写真を AI に送ることへの同意 */
const AGREED = 'words-items-names-and-photos-to-ai'
export const agreed = () => !!localStorage.getItem(AGREED)
export const agree = () => localStorage.setItem(AGREED, 'yes')

let state: { machines?: Machine[]; jobs: Job[] } = { jobs: JSON.parse(localStorage.getItem(KEPT) ?? '[]') }
const listeners = new Set<() => void>()

function set(next: Partial<typeof state>) {
  state = { ...state, ...next }
  const kept = next.jobs && JSON.stringify(next.jobs)
  if (kept && kept !== localStorage.getItem(KEPT)) localStorage.setItem(KEPT, kept)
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

/** 回数を使う終わり方 */
const spent = ({ state, failure }: Partial<Job>) =>
  state === 'made' || failure === 'words_refused' || failure === 'make_unusable'

/** 頼み事を終える。回数を使っていれば、同じ機械で作っている途中の分が持つ、残りの回数も減らす */
function finish(jobs: Job[], id: string, result: Partial<Job>): Job[] {
  const done = jobs.find((job) => job.id === id)
  if (!done) return jobs
  return jobs.flatMap((job) => {
    if (job.id === id) {
      if (result.state !== 'made') return [{ ...job, ...result }]
      return job.batch ? [] : [{ ...job, ...result, photo: undefined }]
    }
    if (!spent(result) || job.machineId !== done.machineId || !isOpen(job) || !job.sent) return [job]
    return [{ ...job, sent: { ...job.sent, left: job.sent.left - 1 } }]
  })
}

/** 一覧に合わせて、頼み事を片付ける */
function tidy(jobs: Job[], machines: Machine[]) {
  const of = ({ machineId }: Job) => machines.find(({ id }) => id === machineId)
  // 席の品が、返事より先に一覧に出ていれば、そこで終える。席と品が重なって見えないようにする
  const arrived = jobs.filter(
    (job) => job.batch && isOpen(job) && of(job)?.items.some(({ words }) => words === job.words),
  )
  return arrived
    .reduce((rest, { id }) => finish(rest, id, { state: 'made' }), jobs)
    .filter((job) => of(job) && (job.state !== 'made' || of(job)!.items.some(({ id }) => id === job.made)))
}

let asked = 0
let shown = 0
/** 自分の機械を取り直し、同じ時に頼み事も変える。後から頼んだ一覧より遅れて届いた一覧は、使わない */
async function refresh(update: (jobs: Job[]) => Job[] = (jobs) => jobs) {
  const turn = ++asked
  const listed = mine(await myMachines())
  const machines = turn > shown ? ((shown = turn), listed) : state.machines!
  set({ machines, jobs: tidy(update(state.jobs), machines) })
  return machines
}

/** 自分の機械を取り直し、途中の頼み事があれば続ける */
export async function loadWorkshop() {
  const machines = await refresh()
  work()
  return machines
}

/** 頼み事を足して、番号を返す。同じ機械の、できなかった題材決めは片付ける */
function add(asking: Omit<Job, 'id' | 'state'>) {
  const id = newId()
  const jobs = state.jobs.filter(
    (job) => !(job.machineId === asking.machineId && job.plan && job.state === 'failed'),
  )
  set({ jobs: [...jobs, { ...asking, id, state: 'making' }] })
  work()
  return id
}

/** 言葉を渡す */
export const order = (machineId: string, words: string, itemId?: string, secret?: boolean, photo?: string) =>
  add({ machineId, words, itemId, secret, photo })

/** テーマを渡して、1台分を頼む */
export const orderSet = (machineId: string, theme: string, plan: NonNullable<Job['plan']>) =>
  add({ machineId, words: theme, plan })

/** できなかった頼み事を、同じ番号でもう一度渡す */
export function retry(id: string) {
  set({ jobs: change(id, { state: 'making', sent: undefined, failure: undefined }) })
  work()
}

/** 頼み事を片付ける */
export const dismiss = (id: string) => set({ jobs: state.jobs.filter((job) => job.id !== id) })

/** 終わっていない頼み事。品を作る物は、作れる回数を1つずつ押さえている */
export const isOpen = ({ state }: Job) => state !== 'made' && state !== 'failed'

/** 言葉から作れる残りの回数。頼んである品の分を引く。題材決めは、引かない */
export function makesLeft(machine: Machine, jobs: Job[]) {
  const open = jobs.filter((job) => job.machineId === machine.id && isOpen(job))
  // サーバーの数には、作っている途中の回が、入っていることも、まだのこともあるので、渡す前の数から引く
  const running = open.find((job) => job.sent)
  return (running?.sent!.left ?? machine.makesLeft!) - open.filter((job) => !job.plan).length
}

/** このページで、返事を待っている頼み事 */
const running = new Set<string>()
function work() {
  for (const job of state.jobs.filter(isOpen)) {
    if (running.has(job.id)) continue
    running.add(job.id)
    void run(job).finally(() => running.delete(job.id))
  }
}

async function run({ id, machineId, words, itemId, secret, photo, plan, sent }: Job) {
  const sibling = state.jobs.find((job) => job.machineId === machineId && !job.plan && isOpen(job) && job.sent)
  const left = sibling?.sent!.left ?? state.machines!.find((machine) => machine.id === machineId)!.makesLeft!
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
  const failed = (error: ApiError) => (jobs: Job[]) => finish(jobs, id, { state: 'failed', failure: error.code })
  let result: (jobs: Job[]) => Job[]
  try {
    if (plan) {
      const slots = await ask(() => planSet(id, machineId, words, plan.standard, plan.secret))
      // 題材の受け取りと、席ごとの頼み事の登録は、1回の保存で行う
      result = (jobs) =>
        jobs.flatMap((job) =>
          job.id === id
            ? slots!.map((slot): Job => ({ id: newId(), machineId, ...slot, batch: true, state: 'making' }))
            : [job],
        )
    } else {
      const item = await ask(() => makeItem(id, machineId, words, itemId, secret, photo))
      result = (jobs) => finish(jobs, id, { state: 'made', made: item?.id })
    }
  } catch (error) {
    result = failed(error as ApiError)
  }
  // できた品と、断られた回も引いた残りの回数を、結果と一緒に見せる
  try {
    await ask(() => refresh(result))
  } catch (error) {
    set({ jobs: failed(error as ApiError)(state.jobs) })
  }
  work()
}

/** この端末に残した、前の利用者の頼み事と同意を消す */
export function forgetWorkshop() {
  localStorage.removeItem(AGREED)
  set({ machines: undefined, jobs: [] })
}
