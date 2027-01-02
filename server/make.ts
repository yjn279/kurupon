// 言葉から設計図と品名を作り、今の品を言葉で直す。AI への頼み方と答えの受け取り方は、題材を決める時（plan.ts）も同じ
import { checkRecipe } from './recipe/check.ts'
import { matches, type Recipe, type Schema } from './recipe/format.ts'
import { answerSchema, editInstructions, instructions, NAME_MAX, PHOTO_RULES, type Label } from './recipe/request.ts'

const MODEL = 'claude-sonnet-5-6'
const EFFORT = 'medium'
// 考える分を含む。上限の大きさの設計図が収まり、費用が跳ねない値
const MAX_TOKENS = 8000
// iOS は応答の無い通信を60秒で切るので、画面への答えは全体で50秒まで。前後のデータベースの処理の分を残す
export const TIMEOUT_MS = 45_000

export type Message = { stop_reason: string | null; content: { type: string; text?: string }[] }
// 公式の部品（@anthropic-ai/sdk）の、ここで使う所
export type Client = { messages: { create: (body: any, options: any) => PromiseLike<Message> } }

type Content =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }

/** AI に頼んで答えを受け取る。投げたら、答えは返っていない。content は利用者のメッセージになる */
export function send(
  client: Client,
  content: string | Content[],
  { system, effort, schema }: { system: object[]; effort: 'low' | 'medium'; schema: object },
  timeoutMs: number,
): PromiseLike<Message> {
  return client.messages.create(
    {
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system,
      messages: [{ role: 'user', content }],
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

/** 品の依頼。作る時と直す時で、指示と、言葉の前に置く物のほかは同じ。写真は、画像と指示を足す */
const design = (
  client: Client,
  before: string[],
  words: string,
  { machine, labels }: Shelving,
  instruction: string,
  photo: string | undefined,
  timeoutMs: number,
) => {
  const content: Content[] = [...before, `機械の名前（分類にだけ使う）：${machine}`, words].map((text) => ({
    type: 'text',
    text,
  }))
  const system: object[] = [{ type: 'text', text: instruction, cache_control: { type: 'ephemeral' } }]
  if (photo !== undefined) {
    content.unshift({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: photo } })
    // キャッシュする指示は、写真の有無で変えない
    system.push({ type: 'text', text: PHOTO_RULES })
  }
  return send(client, content, { system, effort: EFFORT, schema: answerSchema(labels) }, timeoutMs)
}

/** 品を分類するための、機械の名前と小分類の一覧 */
export type Shelving = { machine: string; labels: Label[] }

export const ask = (
  client: Client,
  words: string,
  shelving: Shelving,
  guide: string,
  photo?: string,
  timeoutMs = TIMEOUT_MS,
) => design(client, [], words, shelving, instructions(guide, shelving.labels), photo, timeoutMs)

/** 今の品を言葉で直す。品は利用者ごとに違うので、キャッシュする固定の指示の後ろに置く */
export const askEdit = (
  client: Client,
  words: string,
  { name, recipe }: { name: string; recipe: unknown },
  shelving: Shelving,
  guide: string,
  photo?: string,
  timeoutMs = TIMEOUT_MS,
) => {
  const now = JSON.stringify({ name, recipe })
  return design(client, [now], words, shelving, editInstructions(guide, shelving.labels), photo, timeoutMs)
}

/** 答えから品を取り出す。断られた題材は null。使えない答えは投げる */
export function read(message: Message, labels: Label[]): { name: string; label: number; recipe: Recipe } | null {
  const answer = parse(message, answerSchema(labels))
  if (answer === null) return null
  const { refused, name, label, recipe } = answer as { refused: boolean; name?: string; label?: number; recipe?: unknown }
  if (refused) return null
  if (!name?.trim() || [...name].length > NAME_MAX) throw new Error(`品名: ${name}`)
  if (label === undefined) throw new Error('小分類が無い')
  checkRecipe(recipe)
  return { name, label, recipe }
}
