import { answer, anthropic, failure, refuse, reply, serve } from '../_shared/answer.ts'
import { ask, read } from '../_shared/make.ts'
import { db } from '../_shared/server.ts'

const guide = await Deno.readTextFile(new URL('../_shared/recipe/recipe.md', import.meta.url))

// ほかの項目（設計図など）は読まない
serve(async (userId, { id, machineId, words, itemId, secret }) => {
  if (typeof words !== 'string' || (secret !== undefined && typeof secret !== 'boolean')) return refuse('invalid_set')
  // API を呼ぶ前に、セットと言葉を確かめて1回分を押さえる。済んだ番号なら、その結果を返す
  const begun = await db.rpc('begin_make', {
    id,
    user_id: userId,
    machine_id: machineId,
    words,
    item_id: itemId,
  })
  if (begun.error) return failure(begun.error)
  if (begun.data?.error) return refuse(begun.data.error)
  if (begun.data) return reply(200, begun.data.item)

  return answer(
    id,
    () => ask(anthropic, words, guide),
    read,
    (made) => db.rpc('finish_make', { make_id: id, words, item_id: itemId, secret, ...made }),
  )
})
