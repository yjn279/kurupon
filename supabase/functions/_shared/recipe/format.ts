// 設計図の形式と上限。形はこの JSON Schema、数の上限は LIMITS だけが決める。
// JSON Schema は Claude API の構造化出力にそのまま渡すので、構造化出力が受け付ける書き方だけを使う

export const INKS = {
  // 白から黒
  snow: '#ffffff',
  mist: '#e3e8ef',
  steel: '#b4bcc8',
  coal: '#3b4354',
  ink: '#141931',
  // 赤と桃
  red: '#f5173a',
  berry: '#b81450',
  coral: '#ff6f61',
  pink: '#ff80b8',
  blush: '#ffc2d0',
  // 橙と黄
  orange: '#ff782b',
  apricot: '#ffab7d',
  yolk: '#ffb000',
  lemon: '#ffe51a',
  custard: '#ffd86b',
  // 緑
  lime: '#a7e632',
  leaf: '#6bd146',
  green: '#0ea35f',
  pine: '#0b4a44',
  mint: '#43df9d',
  // 青と紫
  sky: '#31caff',
  ice: '#b4e4ff',
  blue: '#193fff',
  violet: '#8a6cff',
  // 焼き色
  toast: '#ec9a5e',
  amber: '#c4580f',
  cocoa: '#8a5344',
  caramel: '#8a3410',
} as const

/** 仕上げ。省くと matte */
export const FINISHES = ['matte', 'gloss', 'metal', 'clear'] as const

/** [下限, 上限] は両端を含む */
export const LIMITS = {
  paint: [1, 14],
  parts: [1, 100],
  groups: [0, 24],
  /** 繰り返しを展開した後の部品数 */
  expanded: 180,
  /** 空白を詰めた JSON の UTF-8 の大きさ */
  bytes: 10 * 1024,
  /** 位置と点の各成分の絶対値 */
  coordinate: 150,
  /** 回転の各成分の絶対値（度） */
  angle: 360,
  /** 押し込む距離の上限 */
  stroke: 24,
  /** 部品の寸法 d のうち長さを表す値 */
  length: [0.01, 150],
  /** 元を含む繰り返しの個数 */
  copies: [2, 32],
  idLength: 12,
  textLength: 8,
  tubePoints: [2, 18],
  turnPoints: [3, 32],
  cutPoints: [3, 24],
  ballRoundness: [0.5, 1.4],
  hoopArc: [1, 360],
  /** 全体の外接箱の最長辺 */
  size: [10, 160],
  /** 外接箱の各座標の絶対値 */
  extent: 160,
} as const

const string = { type: 'string' } as const
const number = { type: 'number' } as const

const list = <const I>(items: I) => ({ type: 'array', items }) as const

const oneOf = <const V extends readonly (string | number)[]>(type: 'string' | 'integer', values: V) =>
  ({ type, enum: values }) as const

/** required に挙げない項目は省ける */
export const object = <const P extends object, const R extends readonly (keyof P)[]>(properties: P, required: R) =>
  ({ type: 'object', properties, required, additionalProperties: false }) as const

const transform = {
  p: list(number),
  r: list(number),
  rep: list(number),
  go: oneOf('string', ['push', 'light', 'both', 'fixed']),
}

export const RECIPE_SCHEMA = object(
  {
    v: oneOf('integer', [3]),
    touch: oneOf('string', ['rock', 'hop', 'press', 'flash']),
    stroke: number,
    paint: list(
      object(
        {
          id: string,
          ink: oneOf('string', Object.keys(INKS) as (keyof typeof INKS)[]),
          finish: oneOf('string', FINISHES),
        },
        ['id', 'ink'],
      ),
    ),
    groups: list(object({ id: string, ...transform }, ['id'])),
    parts: list(
      object(
        {
          k: oneOf('string', ['box', 'ball', 'pill', 'cone', 'hoop', 'tube', 'turn', 'cut', 'text']),
          c: string,
          d: list(number),
          role: oneOf('string', ['body', 'fit', 'print', 'relief']),
          g: string,
          text: string,
          ...transform,
        },
        ['k', 'c', 'd'],
      ),
    ),
  },
  ['v', 'touch', 'paint', 'groups', 'parts'],
)

type FromSchema<S> = S extends { enum: readonly (infer E)[] }
  ? E
  : S extends { type: 'object'; properties: infer P; required: readonly (infer R)[] }
    ? { [K in keyof P as K extends R ? K : never]: FromSchema<P[K]> } & {
        [K in keyof P as K extends R ? never : K]?: FromSchema<P[K]>
      }
    : S extends { type: 'array'; items: infer I }
      ? FromSchema<I>[]
      : S extends { type: 'number' }
        ? number
        : S extends { type: 'boolean' }
          ? boolean
          : S extends { type: 'string' }
            ? string
            : never

export type Recipe = FromSchema<typeof RECIPE_SCHEMA>
export type Group = Recipe['groups'][number]
export type Part = Recipe['parts'][number]

export type Schema =
  | { readonly type: 'string' | 'integer' | 'number' | 'boolean'; readonly enum?: readonly (string | number)[] }
  | { readonly type: 'array'; readonly items: Schema }
  | {
      readonly type: 'object'
      readonly properties: Readonly<Record<string, Schema>>
      readonly required: readonly string[]
      readonly additionalProperties: false
    }

/** value の項目、型、選択肢が schema のとおりか */
export function matches(schema: Schema, value: unknown): boolean {
  if (schema.type === 'array') {
    return Array.isArray(value) && Array.from(value).every((item) => matches(schema.items, item))
  }
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    return (
      schema.required.every((key) => Object.hasOwn(value, key)) &&
      Object.entries(value).every(
        ([key, item]) => Object.hasOwn(schema.properties, key) && matches(schema.properties[key], item),
      )
    )
  }
  if (schema.enum) return schema.enum.includes(value as string)
  if (schema.type === 'number') return Number.isFinite(value)
  return typeof value === schema.type
}
