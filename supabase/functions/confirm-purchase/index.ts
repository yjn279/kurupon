import { verifyTransaction } from '../_shared/apple.ts'
import { rpc, serve } from '../_shared/purchase.ts'

serve(async (body) => {
  await rpc('confirm_purchase', await verifyTransaction(body?.transaction))
})
