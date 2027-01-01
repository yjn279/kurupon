import type { Machine } from '@/lib'
import { isOpen, makesLeft, type Job } from './workshop'

/** 審査に出せる品の数 */
export const STANDARD = { min: 4, max: 8 }
const SECRET_MAX = 2
/** 1台で、言葉から作れる回数 */
export const MAKES = 20
/** 品名とセットの名前の長さ */
export const NAME_MAX = 20

export const canEdit = ({ status }: Machine) => status === 'draft' || status === 'returned'

export const countOf = ({ items }: Machine) => {
  const secret = items.filter((item) => item.secret).length
  return { standard: items.length - secret, secret }
}

/** 定番が足りないまま、作れる回数が終わったか。シークレットを定番にもどせばそろうときは secret */
function ended(machine: Machine, jobs: Job[]) {
  if (countOf(machine).standard >= STANDARD.min || jobs.some(isOpen) || makesLeft(machine, jobs) > 0) return
  return machine.items.length >= STANDARD.min ? 'secret' : 'over'
}

type Standing = {
  title: string
  lead: string
  /** 審査に出せる */
  ready?: boolean
  end?: 'secret' | 'over'
}

/** 機械のいまの様子。大きい言葉と、添える言葉 */
export function standing(machine: Machine, jobs: Job[]): Standing {
  const { standard, secret } = countOf(machine)
  if (machine.status === 'pending')
    return {
      title: 'ただいま審査中',
      lead: '運営が、中を確かめます。\n待つあいだは、直せません',
    }
  if (machine.status === 'live') return { title: '並んでいます', lead: 'だれでも、まわせます' }
  if (machine.status === 'closed')
    return {
      title: '店じまいしました',
      lead: '持っている品は、\nそのまま残ります',
    }
  if (standard > STANDARD.max)
    return {
      title: `定番が${standard}種`,
      lead: `${STANDARD.max}種までです。\nあと${standard - STANDARD.max}つ、減らしてください`,
    }
  if (secret > SECRET_MAX)
    return {
      title: `シークレットが${secret}種`,
      lead: `${SECRET_MAX}種までです。\nあと${secret - SECRET_MAX}つ、減らしてください`,
    }
  const coming = jobs.filter((job) => (job.plan || job.batch) && isOpen(job))
  if (coming.length)
    return {
      title: coming[0].plan ? '中身を\n考えています' : `あと${coming.length}品`,
      lead: '数分かかります。\nほかの画面に移っても\n平気です',
    }
  const end = ended(machine, jobs)
  if (end === 'over')
    return {
      title: '審査に\n出せません',
      lead: `定番が${STANDARD.min - standard}種たりないまま、\n作れる回数が終わりました`,
      end,
    }
  if (end === 'secret')
    return {
      title: `定番、あと${STANDARD.min - standard}種`,
      lead: 'シークレットを定番に\nもどすと、そろいます',
      end,
    }
  const missed = jobs.filter((job) => job.batch && job.state === 'failed').length
  // 回数が残っていなければ、作り直せるとは言わない
  if (missed && makesLeft(machine, jobs) > 0)
    return {
      title: `${missed}席、\nできません`,
      lead: '押すと、作り直せます',
      ready: standard >= STANDARD.min && !jobs.some(isOpen),
    }
  if (standard < STANDARD.min)
    return {
      title: `定番、あと${STANDARD.min - standard}種`,
      lead: 'そろえて審査に通ると、\nみんながまわせます',
    }
  if (jobs.some(isOpen))
    return {
      title: 'もう少し',
      lead: '作っている品ができたら、\n審査に出せます',
    }
  if (machine.status === 'returned')
    return {
      title: '直して、もう一度',
      lead: '直す品を、押してください。\nコインは不要です',
      ready: true,
    }
  return {
    title: 'そろいました',
    lead: '審査に出すと、\n運営が確かめます',
    ready: true,
  }
}

/** 自分の機械の並びで、名前の下に添える言葉。call は、開けばできることがあるとき */
export function brief(machine: Machine, jobs: Job[]): { note: string; call?: boolean } {
  if (jobs.some(({ state }) => state === 'made')) return { note: 'あけてみる', call: true }
  if (jobs.some(isOpen)) return { note: '作っています' }
  if (jobs.some(({ state }) => state === 'failed')) return { note: 'できませんでした' }
  if (machine.status === 'pending') return { note: '審査中' }
  if (machine.status === 'live') return { note: '並んでいます' }
  if (machine.status === 'closed') return { note: '店じまい' }
  if (ended(machine, jobs) === 'over') return { note: '審査に出せません' }
  if (machine.status === 'returned') return { note: '直して、出せます', call: true }
  const left = STANDARD.min - countOf(machine).standard
  return { note: left > 0 ? `作りかけ　あと${left}種` : '作りかけ' }
}
