// 設計図の形式と上限。形はこの JSON Schema、数の上限は LIMITS だけが決める。
// JSON Schema は Claude API の構造化出力にそのまま渡すので、構造化出力が受け付ける書き方だけを使う

export const INKS = {
  // 白から黒
  snow: '#fffdf8',
  mist: '#e4e4e4',
  steel: '#bdbdbd',
  coal: '#44484c',
  ink: '#24262f',
  // 赤と桃
  red: '#f93236',
  berry: '#c6284c',
  coral: '#ff785c',
  pink: '#ff83ab',
  blush: '#ffbdb7',
  // 橙と黄
  orange: '#f8812e',
  apricot: '#ffb587',
  yolk: '#ffaf19',
  lemon: '#ffd739',
  custard: '#ffdc74',
  // 緑
  lime: '#9cd93b',
  leaf: '#7ad84e',
  green: '#21a967',
  pine: '#154c40',
  mint: '#4acba6',
  // 青と紫
  sky: '#2abdf0',
  ice: '#bfdfec',
  blue: '#2360d6',
  violet: '#8972dc',
  // 焼き色
  toast: '#e69f64',
  amber: '#b85b24',
  cocoa: '#834729',
  caramel: '#a74225',
  // 景品の差し色
  tan: '#f4ba69',
  moss: '#419f4e',
  dew: '#94e4dd',
  peach: '#f59085',
  gold: '#ffb92d',
  rust: '#ce4a2a',
  coffee: '#613727',
  ochre: '#ec952a',
  soup: '#b45626',
  pork: '#db7950',
  brick: '#8c281b',
  tomato: '#e63223',
  poppy: '#f94b32',
  crumb: '#fdcb6a',
  chestnut: '#a36445',
  cream: '#fff5de',
  ivory: '#fff9eb',
  aqua: '#3dc6e6',
  teal: '#0a8ca0',
  lagoon: '#17aeb0',
  jade: '#3cd295',
  azure: '#2570d6',
  navy: '#174480',
  wine: '#72233c',
  bark: '#b9763f',
} as const

/** 仕上げ。省くと matte */
export const FINISHES = ['matte', 'gloss', 'metal', 'clear', 'glow'] as const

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
  /** 見下ろす角度と見上げる角度（度） */
  pitch: 85,
  /** 押し込む距離の上限 */
  stroke: 24,
  /** 仕掛けの数 */
  acts: [1, 2],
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
  /** 休みの姿（alt の組を除く）の外接箱の最長辺 */
  size: [10, 160],
  /** 休みの姿の外接箱の各座標の絶対値 */
  extent: 160,
  /** 仕掛けで動いた姿と alt の組が、休みの外接箱の中心から各軸で広がれる距離。休みの最長辺の何倍か */
  reach: 1.5,
} as const

const string = { type: 'string' } as const
const number = { type: 'number' } as const

export const list = <const I>(items: I) => ({ type: 'array', items }) as const

export const oneOf = <const V extends readonly (string | number)[]>(type: 'string' | 'integer', values: V) =>
  ({ type, enum: values }) as const

/** required に挙げない項目は省ける */
export const object = <const P extends object, const R extends readonly (keyof P)[]>(properties: P, required: R) =>
  ({ type: 'object', properties, required, additionalProperties: false }) as const

/** 仕掛けの動き。r と p の姿へ行って戻る、行って止まる、回る、へこむ、入れ替わる、光る */
export const MOTIONS = ['swing', 'open', 'spin', 'squish', 'swap', 'light'] as const

/** 仕掛け1か所。g の組（省くと品全体）が、先頭の組の原点を支点に動く。alt は swap で代わりに現れる組 */
const act = object({ do: oneOf('string', MOTIONS), g: list(string), alt: list(string), r: list(number), p: list(number) }, [
  'do',
])

const transform = {
  p: list(number),
  r: list(number),
  rep: list(number),
  go: oneOf('string', ['push', 'light', 'both']),
}

export const RECIPE_SCHEMA = object(
  {
    v: oneOf('integer', [3]),
    touch: oneOf('string', ['rock', 'hop', 'press', 'flash']),
    stroke: number,
    acts: list(act),
    yaw: number,
    pitch: number,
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
          role: oneOf('string', ['print']),
          g: string,
          text: string,
          ...transform,
        },
        ['k', 'c', 'd'],
      ),
    ),
  },
  ['v', 'paint', 'groups', 'parts'],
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
export type Act = NonNullable<Recipe['acts']>[number]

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

/** 添える写真は base64 の JPEG。上限は文字数 */
export const PHOTO_MAX = 1_000_000

// JPEG の先頭の FF D8 FF は、base64 で /9j/ になる。長い文字列なので、長さと先頭だけを見る
export const isPhoto = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= PHOTO_MAX && value.startsWith('/9j/')
