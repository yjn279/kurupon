// 言葉から設計図と品名を作る
import { checkRecipe } from './recipe/check.ts'
import { matches, type Recipe } from './recipe/format.ts'
import { ANSWER_SCHEMA, instructions, NAME_MAX } from './recipe/request.ts'

const MODEL = 'claude-sonnet-5-6'
const EFFORT = 'medium'
// 考える分を含む。上限の大きさの設計図が収まり、費用が跳ねない値
const MAX_TOKENS = 8000
// iOS は応答の無い通信を60秒で切るので、画面への答えは全体で50秒まで。前後のデータベースの処理の分を残す
export const TIMEOUT_MS = 45_000

type Message = { stop_reason: string | null; content: { type: string; text?: string }[] }
// 公式の部品（@anthropic-ai/sdk）の、ここで使う所
type Client = { messages: { create: (body: any, options: any) => PromiseLike<Message> } }

/** AI の答えを受け取る。投げたら、答えは返っていない */
export function ask(client: Client, words: string, guide: string, timeoutMs = TIMEOUT_MS): PromiseLike<Message> {
  return client.messages.create(
    {
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: [{ type: 'text', text: instructions(guide), cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: words }],
      output_config: { effort: EFFORT, format: { type: 'json_schema', schema: ANSWER_SCHEMA } },
    },
    // signal は、答えの本文を読み終えるまでを打ち切る
    { maxRetries: 0, signal: AbortSignal.timeout(timeoutMs) },
  )
}

/** 答えから品を取り出す。断られた題材は null。使えない答えは投げる */
export function read(message: Message): { name: string; recipe: Recipe } | null {
  if (message.stop_reason === 'refusal') return null
  if (message.stop_reason !== 'end_turn') throw new Error(`stop_reason: ${message.stop_reason}`)

  const answer: unknown = JSON.parse(message.content.findLast((block) => block.type === 'text')?.text ?? '')
  if (!matches(ANSWER_SCHEMA, answer)) throw new Error('答えの形式')
  const { refused, name, recipe } = answer as { refused: boolean; name?: string; recipe?: unknown }
  if (refused) return null
  if (!name?.trim() || [...name].length > NAME_MAX) throw new Error(`品名: ${name}`)
  checkRecipe(recipe)
  return { name, recipe }
}
