import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import { PurchaseInvalid } from './apple.ts'
import { requireEnv } from './env.ts'

const env = requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY')
const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

// 確認用の Web 版はブラウザーから呼ぶ
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
}

export async function rpc(fn: 'confirm_purchase' | 'refund_purchase', args: Record<string, unknown>) {
  const { error } = await db.rpc(fn, args)
  if (error?.message === 'purchase_invalid') throw new PurchaseInvalid('購入の行と合わない')
  if (error) throw error
}

/** 成功は 200、検証できない物は 400 purchase_invalid、ほかの失敗は 500 */
export function serve(handle: (body: Record<string, unknown> | null) => Promise<void>) {
  Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { headers })
    try {
      await handle(
        await request.json().catch((cause) => {
          throw new PurchaseInvalid('本文が JSON でない', { cause })
        }),
      )
      return Response.json({}, { headers })
    } catch (error) {
      console.error(error)
      return error instanceof PurchaseInvalid
        ? Response.json({ error: 'purchase_invalid' }, { status: 400, headers })
        : Response.json({ error: 'unexpected' }, { status: 500, headers })
    }
  })
}
