// @peculiar/x509 より先に読み込む
import 'npm:reflect-metadata@0.2.2'
import {
  BasicConstraintsExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  X509Certificate,
} from 'npm:@peculiar/x509@3.1.1'
import { compactVerify, decodeProtectedHeader } from 'npm:jose@6.3.1'
import { requireEnv } from './env.ts'

const { APPLE_ROOT_CERTS, APPLE_BUNDLE_ID } = requireEnv('APPLE_ROOT_CERTS', 'APPLE_BUNDLE_ID')

// 信頼するルートは設定の物だけ（DER の base64 をカンマで区切る）
const roots = APPLE_ROOT_CERTS.split(',').map((cert) => new X509Certificate(cert.trim()))

// 取引の署名用の証明書と、その発行元にだけ付く Apple の拡張
const LEAF_MARK = '1.2.840.113635.100.6.11.1'
const INTERMEDIATE_MARK = '1.2.840.113635.100.6.2.1'

const COINS = new Map([
  ['com.yjn279.kurupon.coin1', 1],
  ['com.yjn279.kurupon.coin10', 10],
])

export class PurchaseInvalid extends Error {}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new PurchaseInvalid(reason)
}

async function checkCertificate(cert: X509Certificate, issuer: X509Certificate, ca: boolean, name: string) {
  const now = new Date()
  check(cert.notBefore <= now && now <= cert.notAfter, `${name}の期限`)
  const isCa = cert.getExtension(BasicConstraintsExtension)?.ca === true
  const usages = cert.getExtension(KeyUsagesExtension)?.usages ?? 0
  const needed = ca ? KeyUsageFlags.keyCertSign : KeyUsageFlags.digitalSignature
  check(isCa === ca && (usages & needed) !== 0, `${name}の用途`)
  check(
    cert.issuer === issuer.subject && (await cert.verify({ publicKey: issuer.publicKey, signatureOnly: true })),
    `${name}の署名`,
  )
}

async function verifyChain(x5c: unknown): Promise<X509Certificate> {
  check(Array.isArray(x5c) && x5c.length === 3, '証明書の数')
  const [leaf, intermediate, sentRoot] = x5c.map((cert) => new X509Certificate(cert))
  // 送られてきたルートは、設定のどれを使うかを選ぶためだけに使う
  const root = roots.find((trusted) => trusted.equal(sentRoot))
  check(root, '信頼していないルート')
  await checkCertificate(root, root, true, 'ルート')
  await checkCertificate(intermediate, root, true, '中間')
  await checkCertificate(leaf, intermediate, false, '葉')
  check(intermediate.getExtension(INTERMEDIATE_MARK), '中間の印')
  check(leaf.getExtension(LEAF_MARK), '葉の印')
  return leaf
}

/** Apple の署名を確かめて中身を返す。確かめられない物は、理由を問わず PurchaseInvalid */
export async function verifySigned(jws: unknown): Promise<Record<string, unknown>> {
  try {
    check(typeof jws === 'string', '署名つきの文字列でない')
    const leaf = await verifyChain(decodeProtectedHeader(jws).x5c)
    const key = await leaf.publicKey.export({ name: 'ECDSA', namedCurve: 'P-256' }, ['verify'])
    const { payload } = await compactVerify(jws, key, { algorithms: ['ES256'] })
    return JSON.parse(new TextDecoder().decode(payload))
  } catch (cause) {
    throw cause instanceof PurchaseInvalid ? cause : new PurchaseInvalid('署名の検証', { cause })
  }
}

/** このアプリの、本番か Sandbox の物であること */
export function checkApp(claims: Record<string, unknown>) {
  check(claims.bundleId === APPLE_BUNDLE_ID, 'bundleId')
  check(claims.environment === 'Production' || claims.environment === 'Sandbox', 'environment')
}

/** 取引を検証し、confirm_purchase の引数にして返す */
export async function verifyTransaction(jws: unknown) {
  const claims = await verifySigned(jws)
  checkApp(claims)
  const { productId, quantity, appAccountToken, transactionId, environment, revocationDate } = claims
  const coins = COINS.get(productId as string)
  check(coins, '品番')
  check(quantity === 1, '数量')
  check(typeof appAccountToken === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(appAccountToken), '購入の番号')
  check(typeof transactionId === 'string' && transactionId, '取引の番号')
  return {
    purchase_id: appAccountToken,
    coins,
    transaction_id: transactionId,
    sandbox: environment === 'Sandbox',
    revoked: revocationDate !== undefined,
  }
}
