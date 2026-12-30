import type { Machine } from '@/lib'
import { isOpen, type Job } from './workshop'

/** 審査に出せる品の数 */
export const STANDARD = { min: 4, max: 8 }
export const SECRET_MAX = 2

export const canEdit = ({ status }: Machine) => status === 'draft' || status === 'returned'

export const countOf = ({ items }: Machine) => {
  const secret = items.filter((item) => item.secret).length
  return { standard: items.length - secret, secret }
}

/** 機械のいまの様子。大きい言葉と、添える言葉と、審査に出せるか */
export function standing(machine: Machine, jobs: Job[]): { title: string; lead: string; ready?: boolean } {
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
  if (standard < STANDARD.min)
    return {
      title: `定番、あと${STANDARD.min - standard}種`,
      lead: 'そろったら、審査に出せます',
    }
  if (jobs.some(isOpen))
    return {
      title: 'もう少し',
      lead: '作っている品ができたら、\n審査に出せます',
    }
  if (machine.status === 'returned')
    return {
      title: 'なおったら',
      lead: 'もう一度、審査に出せます。\nコインは不要です',
      ready: true,
    }
  return {
    title: 'そろいました',
    lead: '運営が確かめて、\n並びます',
    ready: true,
  }
}

/** 自分の機械の並びで、名前の下に添える言葉 */
export function brief(machine: Machine, jobs: Job[]) {
  if (jobs.some(({ state }) => state === 'made')) return 'できました'
  if (jobs.some(isOpen)) return '作っています'
  if (jobs.some(({ state }) => state === 'failed')) return 'できませんでした'
  if (machine.status === 'returned') return '戻ってきました'
  if (machine.status === 'pending') return '審査中'
  if (machine.status === 'live') return '並んでいます'
  if (machine.status === 'closed') return '店じまい'
  const left = STANDARD.min - countOf(machine).standard
  return left > 0 ? `作りかけ　あと${left}種` : '作りかけ'
}
