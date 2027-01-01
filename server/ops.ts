// 運営の入口。書く操作は Data Studio で SQL を流すので、ここは審査の下見が読む口だけ
import { requireEnv } from './env.ts'
import { ApiError } from './errors.ts'

/**
 * 運営の鍵を持つ依頼だけを通す。鍵が設定されていなければ失敗する。
 * かかる時間から鍵を推し量れないように、長さのそろう SHA-256 の値を、一定の時間で比べる
 */
export async function requireOperator(env: Env, request: Request) {
  const { OPERATOR_KEY } = requireEnv(env, 'OPERATOR_KEY')
  const given = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? ''
  const digest = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  if (!crypto.subtle.timingSafeEqual(await digest(given), await digest(OPERATOR_KEY)))
    throw new ApiError('operator_only', 401)
}

/** 審査待ちの機械の全部と、その品の全部（シークレットの名前と言葉も）。古い順 */
export function pendingSets(sql: SqlStorage) {
  return sql
    .exec<{ id: string; name: string; color: string; capsuleColor: string; shape: string }>(
      `SELECT id, name, color, capsule_color AS capsuleColor, shape FROM sets
       WHERE status = 'pending' ORDER BY created_at, id`,
    )
    .toArray()
    .map((set) => ({
      ...set,
      labels: sql
        .exec<{ name: string }>(
          'SELECT l.name FROM set_labels x JOIN labels l ON l.id = x.label_id WHERE x.set_id = ? ORDER BY l.id',
          set.id,
        )
        .toArray()
        .map(({ name }) => name),
      items: sql
        .exec<{ name: string; words: string; secret: number; recipe: string }>(
          'SELECT name, words, secret, recipe FROM items WHERE set_id = ? ORDER BY secret, position',
          set.id,
        )
        .toArray()
        .map((item) => ({ ...item, secret: Boolean(item.secret), recipe: JSON.parse(item.recipe) as unknown })),
    }))
}
