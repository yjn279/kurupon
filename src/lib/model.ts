// 画面が受け取るデータの形と、値の決まり
import type { Slot } from '../../supabase/functions/_shared/plan.ts'
import type { Recipe } from '../../supabase/functions/_shared/recipe/format.ts'

export type { Recipe, Slot }

export const COIN_YEN = 100
/** 2台目からの、セットを作る値段 */
export const SET_COINS = 3
export const MONTHLY_LIMIT_YEN = 10000
export const CREATOR_YEN = 40
export const PAYOUT_MIN_YEN = 3000
export const WORDS_MAX = 60
/** テーマからまとめて作るのに要る残りの回数。1台分の最大（定番8とシークレット2） */
export const SET_MAKES = 10
/** 機械の屋根の形。しかく、まるやね、さんかく屋根、みみ付き */
export const SHAPES = ['box', 'dome', 'gable', 'ears'] as const
export type Shape = (typeof SHAPES)[number]

/** 機械の見た目。色は6桁の色 */
export type Look = { color: string; capsuleColor: string; shape: Shape }

export type Item = {
  id: string
  machineId: string
  machineName: string
  /** 見せてはいけないシークレットは null */
  name: string | null
  recipe: Recipe
  /** 自分の機械の品のときだけ */
  words: string | null
  secret: boolean
  /** 0〜1 */
  rate: number
  /** 開けて持っている数 */
  owned: number
  /** そのうち交換に出している数 */
  offered: number
  /** 「ほしい」の印 */
  wanted: boolean
}

export type Machine = Look & {
  id: string
  name: string
  /** 題材を決めたテーマ。自分の機械のときだけ */
  theme: string | null
  official: boolean
  mine: boolean
  status: 'draft' | 'pending' | 'live' | 'returned' | 'closed'
  /** 自分の機械のときだけ */
  note: string | null
  /** 自分の機械のときだけ。言葉から作れる残りの回数 */
  makesLeft: number | null
  /** 定番、シークレットの順 */
  items: Item[]
}

/** 一覧に並ぶ1台。sample は、窓に載せる品 */
export type MachineCard = Look & { id: string; name: string; sample: Recipe }

/** 大分類（parent が null）か小分類。machines は、そのラベルの機械の台数 */
export type Label = { id: number; parent: number | null; name: string; machines: number }

/** 一覧の続きの目印。中身は見ずに、次の呼び出しに渡す */
export type Cursor = { at: string; id: string }

/** 一覧の1ページ。total と labels は、最初のページにだけ入る */
export type MachinePage = { machines: MachineCard[]; next: Cursor | null; total?: number; labels?: Label[] }

export type Capsule = { id: string; machineId: string; machineName: string; /** カプセルの色 */ color: string; createdAt: string }

/** 呼び名の言葉。サーバーは番号で持つので、言葉は末尾に足すだけで、順を変えない */
export const NICKNAME_FIRST = [
  'ねぼすけ', 'のんびり', 'くいしんぼ', 'はりきり', 'ふんわり', 'まんまる', 'ぴかぴか', 'ころころ',
  'うっかり', 'にこにこ', 'すやすや', 'わくわく', 'てくてく', 'もぐもぐ', 'しっかり', 'のびのび',
  'ほかほか', 'そよそよ', 'きらきら', 'ゆらゆら', 'ぽかぽか', 'はらぺこ', 'ごきげん', 'ひなたの',
]
export const NICKNAME_SECOND = [
  'ラッコ', 'カエル', 'タコ', 'ペンギン', 'ハリネズミ', 'フクロウ', 'アザラシ', 'リス',
  'カメ', 'クジラ', 'ヤギ', 'モグラ', 'プリン', 'だんご', 'おにぎり', 'どんぐり',
  'ポスト', 'ふうせん', 'こけし', 'だるま', 'ヨーヨー', 'やかん', 'じょうろ', 'こま',
]
/** first と second は、言葉の番号 */
export type Nickname = { first: number; second: number; number: number }
export const nicknameText = ({ first, second, number }: Nickname) => `${NICKNAME_FIRST[first]}${NICKNAME_SECOND[second]} ${number}`
/** code は、友だちになるための合言葉。8文字で、見間違える字（0 1 I L O）を使わない */
export type Profile = { nickname: Nickname; code: string }
/** 貼り付けた文からも、合言葉を取り出す。見つからなければ、そのまま送る */
export const readCode = (text: string) => {
  const plain = text.normalize('NFKC').toUpperCase().replace(/\s/g, '')
  return plain.match(/[2-9A-HJKMNP-Z]{8}/)?.[0] ?? plain
}
/** 自分が合言葉を入れた相手。friend でない相手は、こちらを入れるのを待っている。id は公開用の番号 */
export type Friend = { id: string; nickname: Nickname; friend: boolean }
/** 友だちが持っている品。見え方は、見る人の持ち物で決まる */
export type FriendShelf = { id: string; nickname: Nickname; machines: { id: string; name: string; items: Item[] }[] }

/** done は、自分が出して成立し、まだ見ていない物。nickname は、ほかの人の募集を出した人の呼び名 */
export type Trade = { id: string; mine: boolean; give: Item; want: Item; canAccept: boolean; done: boolean; nickname: Nickname | null }

export type Me = {
  anonymous: boolean
  /** マイナスもある */
  coins: number
  /** きょうの無料のあと回数 */
  freeRolls: number
  /** 7日ごとの1回に向けて、たまった日数。0〜7で、7の日は1回多い */
  stamps: number
  /** 今月あと何円分のコインを買えるか */
  coinYenLeft: number
  /** 次に新しく作るセットに要る枚数 */
  nextSetCoins: 0 | typeof SET_COINS
  /** 収益の合計 */
  earnedYen: number
  /** まだ申請していない額 */
  payableYen: number
}

export type SetDraft = Look & { name: string; items: { id: string; name: string; secret: boolean }[] }

/** 日本時間の日付 */
export const jstDate = (at: string | number = Date.now()) => new Date(new Date(at).getTime() + 9 * 3600_000).toISOString().slice(0, 10)

/**
 * きょうの無料のあと回数と、たまった日数。pulls は利用者が回した記録の全部。
 * 本番用の supabase/migrations の free_state と同じ式
 */
export function freeState(pulls: { createdAt: string; freeOn: string | null }[]): Pick<Me, 'freeRolls' | 'stamps'> {
  const today = jstDate()
  const dates = new Set(pulls.map((pull) => jstDate(pull.createdAt)))
  const past = [...dates].filter((date) => date < today).sort()
  /** 初めて回した日を1日目とした、きょうの番号 */
  const day = (Date.parse(today) - Date.parse(past[0] ?? today)) / 86_400_000 + 1
  const bonus = (past.length + 1) % 7 === 0
  const allowance = (day === 1 ? 10 : day <= 3 ? 5 : day <= 7 ? 3 : 1) + (bonus ? 1 : 0)
  return {
    freeRolls: Math.max(allowance - pulls.filter((pull) => pull.freeOn === today).length, 0),
    stamps: bonus ? 7 : (past.length + (dates.has(today) ? 1 : 0)) % 7,
  }
}
