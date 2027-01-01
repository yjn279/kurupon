// StoreKit と App Store の通知の、署名つきの文字列の確かめ
// @peculiar/x509 より先に読み込む
import 'reflect-metadata'
import {
  BasicConstraintsExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  X509Certificate,
} from '@peculiar/x509'
import { compactVerify, decodeProtectedHeader } from 'jose'
import { requireEnv } from './env.ts'
import { ApiError } from './errors.ts'

// 取引の署名用の証明書と、その発行元にだけ付く Apple の拡張
const LEAF_MARK = '1.2.840.113635.100.6.11.1'
const INTERMEDIATE_MARK = '1.2.840.113635.100.6.2.1'

const COINS = new Map([
  ['com.yjn279.kurupon.coin1', 1],
  ['com.yjn279.kurupon.coin10', 10],
])

/** 検証できない物。理由は記録にだけ残す */
export function refuse(reason: string) {
  console.warn(`購入を断りました: ${reason}`)
  return new ApiError('purchase_invalid')
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw refuse(reason)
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

async function verifyChain(x5c: unknown, roots: X509Certificate[]): Promise<X509Certificate> {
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

/** Apple の署名を確かめて中身を返す。確かめられない物は、理由を問わず purchase_invalid */
export async function verifySigned(env: Env, jws: unknown): Promise<Record<string, unknown>> {
  // 信頼するルートは設定の物だけ（DER の base64 をカンマで区切る）。
  // 設定の誤りは検証できない物ではないので、下の try の外で読んで失敗させる
  const roots = requireEnv(env, 'APPLE_ROOT_CERTS')
    .APPLE_ROOT_CERTS.split(',')
    .map((cert) => new X509Certificate(cert.trim()))
  try {
    check(typeof jws === 'string', '署名つきの文字列でない')
    const leaf = await verifyChain(decodeProtectedHeader(jws).x5c, roots)
    const key = await leaf.publicKey.export({ name: 'ECDSA', namedCurve: 'P-256' }, ['verify'])
    const { payload } = await compactVerify(jws, key, { algorithms: ['ES256'] })
    return JSON.parse(new TextDecoder().decode(payload))
  } catch (cause) {
    throw cause instanceof ApiError ? cause : refuse(`署名の検証 ${cause}`)
  }
}

/** このアプリの、本番か Sandbox の物であること */
export function checkApp(env: Env, claims: Record<string, unknown>) {
  check(claims.bundleId === requireEnv(env, 'APPLE_BUNDLE_ID').APPLE_BUNDLE_ID, 'bundleId')
  check(claims.environment === 'Production' || claims.environment === 'Sandbox', 'environment')
}

/** 取引を検証し、購入の行に反映する値にして返す */
export async function verifyTransaction(env: Env, jws: unknown) {
  const claims = await verifySigned(env, jws)
  checkApp(env, claims)
  const { productId, quantity, appAccountToken, transactionId, environment, revocationDate } = claims
  const coins = COINS.get(productId as string)
  check(coins, '品番')
  check(quantity === 1, '数量')
  check(typeof appAccountToken === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(appAccountToken), '購入の番号')
  check(typeof transactionId === 'string' && transactionId, '取引の番号')
  return {
    // StoreKit の番号は大文字のことがある
    purchaseId: appAccountToken.toLowerCase(),
    coins,
    transactionId,
    sandbox: environment === 'Sandbox',
    revoked: revocationDate !== undefined,
  }
}
