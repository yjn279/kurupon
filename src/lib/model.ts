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
}

export type Machine = {
  id: string
  name: string
  color: string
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

export type Capsule = { id: string; machineId: string; machineName: string; color: string; createdAt: string }

/** done は、自分が出して成立し、まだ見ていない物 */
export type Trade = { id: string; mine: boolean; give: Item; want: Item; canAccept: boolean; done: boolean }

export type Me = {
  anonymous: boolean
  /** マイナスもある */
  coins: number
  /** きょうの無料が残っているか */
  freeRoll: boolean
  /** 今月あと何円分のコインを買えるか */
  coinYenLeft: number
  /** 次に新しく作るセットに要る枚数 */
  nextSetCoins: 0 | typeof SET_COINS
  /** 収益の合計 */
  earnedYen: number
  /** まだ申請していない額 */
  payableYen: number
}

export type SetDraft = { name: string; color: string; items: { id: string; name: string; secret: boolean }[] }
