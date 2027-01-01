// 言葉から設計図と品名を作る。AI への頼み方と答えの受け取り方は、題材を決める時（plan.ts）も同じ
import { checkRecipe } from './recipe/check.ts'
import { matches, type Recipe, type Schema } from './recipe/format.ts'
import { ANSWER_SCHEMA, instructions, NAME_MAX } from './recipe/request.ts'

const MODEL = 'claude-sonnet-5-6'
const EFFORT = 'medium'
// 考える分を含む。上限の大きさの設計図が収まり、費用が跳ねない値
const MAX_TOKENS = 8000
// iOS は応答の無い通信を60秒で切るので、画面への答えは全体で50秒まで。前後のデータベースの処理の分を残す
export const TIMEOUT_MS = 45_000

export type Message = { stop_reason: string | null; content: { type: string; text?: string }[] }
// 公式の部品（@anthropic-ai/sdk）の、ここで使う所
export type Client = { messages: { create: (body: any, options: any) => PromiseLike<Message> } }

/** AI に頼んで答えを受け取る。投げたら、答えは返っていない。words は利用者のメッセージになる */
export function send(
  client: Client,
  words: string,
  { system, effort, schema }: { system: object[]; effort: 'low' | 'medium'; schema: object },
  timeoutMs: number,
): PromiseLike<Message> {
  return client.messages.create(
    {
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system,
      messages: [{ role: 'user', content: words }],
      output_config: { effort, format: { type: 'json_schema', schema } },
    },
    // signal は、答えの本文を読み終えるまでを打ち切る
    { maxRetries: 0, signal: AbortSignal.timeout(timeoutMs) },
  )
}

/** 答えの JSON を取り出す。AI が断った回は null。形の違う答えは投げる */
export function parse(message: Message, schema: Schema): unknown {
  if (message.stop_reason === 'refusal') return null
  if (message.stop_reason !== 'end_turn') throw new Error(`stop_reason: ${message.stop_reason}`)

  const answer: unknown = JSON.parse(message.content.findLast((block) => block.type === 'text')?.text ?? '')
  if (!matches(schema, answer)) throw new Error('答えの形式')
  return answer
}

export const ask = (client: Client, words: string, guide: string, timeoutMs = TIMEOUT_MS) =>
  send(
    client,
    words,
    {
      system: [{ type: 'text', text: instructions(guide), cache_control: { type: 'ephemeral' } }],
      effort: EFFORT,
      schema: ANSWER_SCHEMA,
    },
    timeoutMs,
  )

/** 答えから品を取り出す。断られた題材は null。使えない答えは投げる */
export function read(message: Message): { name: string; recipe: Recipe } | null {
  const answer = parse(message, ANSWER_SCHEMA)
  if (answer === null) return null
  const { refused, name, recipe } = answer as { refused: boolean; name?: string; recipe?: unknown }
  if (refused) return null
  if (!name?.trim() || [...name].length > NAME_MAX) throw new Error(`品名: ${name}`)
  checkRecipe(recipe)
  return { name, recipe }
}
