import { checkApp, verifySigned, verifyTransaction } from '../_shared/apple.ts'
import { rpc, serve } from '../_shared/purchase.ts'

serve(async (body) => {
  const { notificationType, data, signedDate } = await verifySigned(body?.signedPayload)
  if (notificationType !== 'REFUND' && notificationType !== 'REFUND_REVERSED') return

  const claims = (data ?? {}) as Record<string, unknown>
  checkApp(claims)
  // 返金かどうかは、取引の印ではなく通知の種類で決める
  const { revoked: _, ...transaction } = await verifyTransaction(claims.signedTransactionInfo)
  await rpc('refund_purchase', {
    ...transaction,
    refunded: notificationType === 'REFUND',
    signed_at: new Date(signedDate as number).toISOString(),
  })
})
