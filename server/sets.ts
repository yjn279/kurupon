// 作りかけの機械を直す時と、AI で作る時に共通の確かめ
import { ApiError } from './errors.ts'
import { runningSince } from './views.ts'

/** 直せるのは、自分の作りかけと、戻されてまだ誰も回していない機械 */
export function lockEditableSet(sql: SqlStorage, uid: string | null, machineId: string | null) {
  const found = sql
    .exec(
      `SELECT 1 FROM sets s WHERE s.id = ? AND s.creator_id = ? AND s.status IN ('draft', 'returned') AND NOT EXISTS (
         SELECT 1 FROM capsules c JOIN items i ON i.id = c.item_id WHERE i.set_id = s.id
       )`,
      machineId,
      uid,
    )
    .toArray()
  if (!found.length) throw new ApiError('invalid_set')
}

/** 作っている途中の回がある */
export const isMaking = (sql: SqlStorage, machineId: string, now: string) =>
  sql
    .exec('SELECT 1 FROM makes WHERE set_id = ? AND done_at IS NULL AND created_at > ?', machineId, runningSince(now))
    .toArray().length > 0
