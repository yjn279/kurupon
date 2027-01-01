import type { User } from '../auth.ts'
import { creator } from './creator.ts'
import { friendRpc } from './friends.ts'
import { machineRpc } from './machines.ts'
import { play } from './play.ts'
import { purchaseRpc } from './purchases.ts'
import { tradeRpc } from './trades.ts'

/**
 * POST /rpc/<名前> で呼ぶ関数。args は依頼の本文のオブジェクトで、値の形は確かめていない。
 * now は依頼を受けた日時。1つの取引の中で実行し、例外を投げれば巻き戻る。取引を保つため、await しない
 */
export type Rpc = (context: { sql: SqlStorage; user: User; now: string }, args: Record<string, unknown>) => unknown

/** 分野ごとのファイルの関数を、ここに並べる。並んでいない名前は呼べない */
export const rpc: Record<string, Rpc> = { ...play, ...machineRpc, ...purchaseRpc, ...creator, ...tradeRpc, ...friendRpc }
