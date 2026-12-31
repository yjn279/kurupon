// AI に頼む Edge Function の共通部分。本人の確認と、押さえた1回の終え方
import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0'
import { cors } from './cors.ts'
import { requireEnv } from './env.ts'
import type { Message } from './make.ts'
import { db } from './server.ts'

// 鍵と送り先は、公式の部品が設定から読む
requireEnv('ANTHROPIC_API_KEY')
export const anthropic = new Anthropic()

const STATUS = {
  sign_in_required: 401,
  invalid_set: 400,
  make_limit: 400,
  make_running: 409,
  words_refused: 400,
  make_failed: 502,
  make_unusable: 502,
  unexpected: 500,
}

export const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors })
export const refuse = (error: keyof typeof STATUS) => reply(STATUS[error], { error })

/** データベースの関数が返す決まりのエラー名は、そのまま画面に返す */
export function failure(error: { message: string }) {
  const name = (['invalid_set', 'make_limit', 'make_running'] as const).find((known) => known === error.message)
  if (!name) throw error
  return refuse(name)
}

/** 本登録した利用者の依頼だけを handle に渡す */
export function serve(handle: (userId: string, body: any) => Promise<Response>) {
  Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    try {
      const token = request.headers.get('Authorization')?.replace('Bearer ', '')
      const { data, error: invalidToken } = await db.auth.getUser(token ?? '')
      if (invalidToken) console.error(invalidToken)
      if (invalidToken || data.user.is_anonymous) return refuse('sign_in_required')
      return await handle(data.user.id, await request.json())
    } catch (error) {
      console.error(error)
      return refuse('unexpected')
    }
  })
}

/**
 * 押さえた1回で AI に頼み、答えを保存して返す。
 * read は、断られた答えなら null を返し、使えない答えなら投げる
 */
export async function answer<Made>(
  makeId: string,
  ask: () => PromiseLike<Message>,
  read: (message: Message) => Made | null,
  finish: (made: Made) => PromiseLike<{ data: unknown; error: unknown }>,
) {
  /** 保存せずに回を終える。AI が答えた回は、画面へのエラー名を渡して数える。make_failed は数えない回だけに返す */
  const drop = async (answered?: 'words_refused' | 'make_unusable') => {
    const { error } = await db.rpc('drop_make', { make_id: makeId, error: answered })
    if (error) throw error
  }

  // 答えが返った回は、費用がかかるので、保存できなくても数える
  let message
  try {
    message = await ask()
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
    await drop('make_unusable')
    return refuse('make_unusable')
  }
  if (made === null) {
    await drop('words_refused')
    return refuse('words_refused')
  }

  const finished = await finish(made)
  if (finished.error) {
    console.error(finished.error)
    await drop('make_unusable')
    return refuse('make_unusable')
  }
  return reply(200, finished.data)
}
