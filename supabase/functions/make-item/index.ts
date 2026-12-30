import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0'
import { cors } from '../_shared/cors.ts'
import { requireEnv } from '../_shared/env.ts'
import { ask, read } from '../_shared/make.ts'
import { db } from '../_shared/server.ts'

// 鍵と送り先は、公式の部品が設定から読む
requireEnv('ANTHROPIC_API_KEY')
const anthropic = new Anthropic()
const guide = await Deno.readTextFile(new URL('../_shared/recipe/recipe.md', import.meta.url))

const STATUS = {
  sign_in_required: 401,
  invalid_set: 400,
  make_limit: 400,
  make_running: 409,
  words_refused: 400,
  make_failed: 502,
  unexpected: 500,
}

const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors })
const refuse = (error: keyof typeof STATUS) => reply(STATUS[error], { error })

/** データベースの関数が返す決まりのエラー名は、そのまま画面に返す */
function failure(error: { message: string }) {
  const name = (['invalid_set', 'make_limit', 'make_running', 'make_failed'] as const).find((known) => known === error.message)
  if (!name) throw error
  return refuse(name)
}

async function make(request: Request) {
  const token = request.headers.get('Authorization')?.replace('Bearer ', '')
  const { data, error: invalidToken } = await db.auth.getUser(token ?? '')
  if (invalidToken) console.error(invalidToken)
  if (invalidToken || data.user.is_anonymous) return refuse('sign_in_required')

  // ほかの項目（設計図など）は読まない
  const { id, machineId, words, itemId } = await request.json()
  if (typeof words !== 'string') return refuse('invalid_set')
  // API を呼ぶ前に、セットと言葉を確かめて1回分を押さえる。済んだ番号なら、その結果を返す
  const begun = await db.rpc('begin_make', {
    id,
    user_id: data.user.id,
    machine_id: machineId,
    words,
    item_id: itemId,
  })
  if (begun.error) return failure(begun.error)
  if (begun.data?.error) return refuse(begun.data.error)
  if (begun.data) return reply(200, begun.data.item)

  /** 保存せずに回を終える。AI が答えた回は、画面へのエラー名を渡して数える */
  const drop = async (answered?: 'words_refused' | 'make_failed' | 'invalid_set') => {
    const { error } = await db.rpc('drop_make', { make_id: id, error: answered })
    if (error) throw error
  }

  // 答えが返った回は、費用がかかるので、保存できなくても数える
  let message
  try {
    message = await ask(anthropic, words, guide)
  } catch (error) {
    console.error(error)
    await drop()
    return refuse('make_failed')
  }
  let made
  try {
    made = read(message)
  } catch (error) {
    console.error(error)
    await drop('make_failed')
    return refuse('make_failed')
  }
  if (!made) {
    await drop('words_refused')
    return refuse('words_refused')
  }

  const finished = await db.rpc('finish_make', { make_id: id, words, item_id: itemId, ...made })
  if (finished.error) {
    await drop(finished.error.message === 'invalid_set' ? 'invalid_set' : 'make_failed')
    return failure(finished.error)
  }
  return reply(200, finished.data)
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
  try {
    return await make(request)
  } catch (error) {
    console.error(error)
    return refuse('unexpected')
  }
})
