import { answer, anthropic, failure, refuse, reply, serve } from '../_shared/answer.ts'
import { askPlan, readPlan } from '../_shared/plan.ts'
import { db } from '../_shared/server.ts'

serve(async (userId, { id, machineId, theme, standard, secret }) => {
  const counted = [standard, secret].every((count) => count === undefined || Number.isInteger(count))
  if (typeof theme !== 'string' || !counted) return refuse('invalid_set')
  // API を呼ぶ前に、セット、テーマ、個数を確かめて1回分を押さえる。題材が決まったセットなら、それを返す
  const begun = await db.rpc('begin_plan', { id, user_id: userId, machine_id: machineId, theme, standard, secret })
  if (begun.error) return failure(begun.error)
  if (begun.data?.error) return refuse(begun.data.error)
  if (begun.data) return reply(200, begun.data)

  return answer(
    id,
    () => askPlan(anthropic, theme, { standard, secret }),
    (message) => readPlan(message, { standard, secret }),
    (slots) => db.rpc('finish_plan', { make_id: id, theme, slots }),
  )
})
