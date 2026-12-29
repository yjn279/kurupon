import { PurchaseInvalid } from './apple.ts'
import { cors, db } from './server.ts'

export async function rpc(fn: 'confirm_purchase' | 'refund_purchase', args: Record<string, unknown>) {
  const { error } = await db.rpc(fn, args)
  if (error?.message === 'purchase_invalid') throw new PurchaseInvalid('購入の行と合わない')
  if (error) throw error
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
