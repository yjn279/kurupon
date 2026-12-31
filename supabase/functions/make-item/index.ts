import { answer, anthropic, failure, refuse, reply, serve } from '../_shared/answer.ts'
import { ask, askEdit, read, type Shelving } from '../_shared/make.ts'
import { db } from '../_shared/server.ts'

const guide = await Deno.readTextFile(new URL('../_shared/recipe/recipe.md', import.meta.url))

// itemId があれば、その品を words のとおりに直す。品名と設計図はデータベースから読み、ほかの項目は読まない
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

  // 直す時も、品の言葉（元の題材）は変えない
  let subject = words
  let shelving: Shelving
  return answer(
    id,
    async () => {
      // 機械の名前と小分類の一覧は、データベースから読む
      const set = await db.from('sets').select('name').eq('id', machineId).single()
      if (set.error) throw set.error
      const labels = await db
        .from('labels')
        .select('id, name')
        .not('parent_id', 'is', null)
        .order('parent_id')
        .order('position')
        .order('id')
      if (labels.error) throw labels.error
      shelving = { machine: set.data.name, labels: labels.data }
      if (!itemId) return ask(anthropic, words, shelving, guide)
      const item = await db.from('items').select('name, words, recipe').eq('id', itemId).single()
      if (item.error) throw item.error
      subject = item.data.words
      return askEdit(anthropic, words, item.data, shelving, guide)
    },
    (message) => read(message, shelving.labels),
    (made) => db.rpc('finish_make', { make_id: id, words: subject, item_id: itemId, secret, ...made }),
  )
})
