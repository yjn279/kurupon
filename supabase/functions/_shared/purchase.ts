import { PurchaseInvalid } from './apple.ts'
import { cors } from './cors.ts'
import { requireEnv } from './env.ts'

const env = requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY')
const key = env.SUPABASE_SERVICE_ROLE_KEY

// supabase-js は読み込みに CPU 時間がかかるので、ここでは使わない。
// 証明書の検証と合わせて、実行環境の上限（使い回す1つの実行単位につき2秒）を使い切りやすくなる
export async function rpc(fn: 'confirm_purchase' | 'refund_purchase', args: Record<string, unknown>) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (response.ok) return
  const { message } = await response.json()
  if (message === 'purchase_invalid') throw new PurchaseInvalid('購入の行と合わない')
  throw new Error(`${fn}: ${response.status} ${message}`)
}

/** 成功は 200、検証できない物は 400 purchase_invalid、ほかの失敗は 500 */
export function serve(handle: (body: Record<string, unknown> | null) => Promise<void>) {
  Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
    try {
      await handle(
        await request.json().catch((cause) => {
          throw new PurchaseInvalid('本文が JSON でない', { cause })
        }),
      )
      return Response.json({}, { headers: cors })
    } catch (error) {
      console.error(error)
      return error instanceof PurchaseInvalid
        ? Response.json({ error: 'purchase_invalid' }, { status: 400, headers: cors })
        : Response.json({ error: 'unexpected' }, { status: 500, headers: cors })
    }
  })
}
