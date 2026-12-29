import { checkApp, verifySigned, verifyTransaction } from '../_shared/apple.ts'
import { rpc, serve } from '../_shared/purchase.ts'

serve(async (body) => {
  const { notificationType, data } = await verifySigned(body?.signedPayload)
  if (notificationType !== 'REFUND' && notificationType !== 'REFUND_REVERSED') return

  const claims = (data ?? {}) as Record<string, unknown>
  checkApp(claims)
  await rpc('refund_purchase', {
    ...(await verifyTransaction(claims.signedTransactionInfo)),
    refunded: notificationType === 'REFUND',
  })
})
