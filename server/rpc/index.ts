import type { User } from '../auth.ts'

/**
 * POST /rpc/<名前> で呼ぶ関数。args は依頼の本文で、型は確かめていない。
 * 1つの取引の中で実行し、例外を投げれば巻き戻る。取引を保つため、await しない
 */
export type Rpc = (context: { sql: SqlStorage; user: User }, args: Record<string, unknown>) => unknown

/** 分野ごとのファイルの関数を、ここに並べる。並んでいない名前は呼べない */
export const rpc: Record<string, Rpc> = {}
