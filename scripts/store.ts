// @peculiar/x509 より先に読み込む
import 'reflect-metadata'
import * as x509 from '@peculiar/x509'
import { createPrivateKey, randomUUID, sign } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// 手元だけで使う App Store の代役。試験用の認証局は npm run server が毎回作り、git に入らない場所に置く
const pkiFile = resolve(dirname(fileURLToPath(import.meta.url)), '../supabase/.temp/apple-test.json')

export const KeyUsageFlags = x509.KeyUsageFlags
export const BUNDLE_ID = 'app.kurupoka'
export const LEAF_MARK = '1.2.840.113635.100.6.11.1'
export const INTERMEDIATE_MARK = '1.2.840.113635.100.6.2.1'

/** cert は DER、key は PKCS#8 の base64 */
export type Issued = { cert: string; key: string }
export type Chain = [leaf: Issued, intermediate: Issued, root: Issued]

export type CertificateOptions = {
  issuer?: Issued
  ca?: boolean
  /** 証明書に書く「認証局かどうか」。無ければ ca と同じ */
  basicCa?: boolean
  usages?: x509.KeyUsageFlags
  mark?: string
  notBefore?: Date
  notAfter?: Date
}

const day = 24 * 60 * 60 * 1000

/** 試験用の証明書を作る。issuer が無ければ自己署名のルート */
export async function issue(name: string, options: CertificateOptions = {}): Promise<Issued> {
  const { issuer, ca = true, mark } = options
  const usages = options.usages ?? (ca ? x509.KeyUsageFlags.keyCertSign : x509.KeyUsageFlags.digitalSignature)
  // Apple と同じく、認証局は P-384、署名用の葉は P-256
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: ca ? 'P-384' : 'P-256' }, true, [
    'sign',
    'verify',
  ])
  const subject = `CN=Kurupoka Test ${name}`
  const signingKey = issuer
    ? await crypto.subtle.importKey(
        'pkcs8',
        Buffer.from(issuer.key, 'base64'),
        { name: 'ECDSA', namedCurve: 'P-384' },
        false,
        ['sign'],
      )
    : keys.privateKey
  const certificate = await x509.X509CertificateGenerator.create({
    subject,
    issuer: issuer ? new x509.X509Certificate(issuer.cert).subject : subject,
    publicKey: keys.publicKey,
    signingKey,
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-384' },
    notBefore: options.notBefore ?? new Date(Date.now() - day),
    notAfter: options.notAfter ?? new Date(Date.now() + 365 * day),
    extensions: [
      new x509.BasicConstraintsExtension(options.basicCa ?? ca, undefined, true),
      new x509.KeyUsagesExtension(usages, true),
      // 中身は ASN.1 の NULL
      ...(mark ? [new x509.Extension(mark, false, new Uint8Array([5, 0]))] : []),
    ],
  })
  return {
    cert: Buffer.from(certificate.rawData).toString('base64'),
    key: Buffer.from(await crypto.subtle.exportKey('pkcs8', keys.privateKey)).toString('base64'),
  }
}

export async function createTestPki() {
  const root = await issue('Root')
  const intermediate = await issue('Intermediate', { issuer: root, mark: INTERMEDIATE_MARK })
  const leaf = await issue('Leaf', { issuer: intermediate, ca: false, mark: LEAF_MARK })
  // 信頼するルートでも期限が切れていれば通らないことを試験するためのルート
  const expiredRoot = await issue('Expired Root', {
    notBefore: new Date(Date.now() - 2 * day),
    notAfter: new Date(Date.now() - day),
  })
  mkdirSync(dirname(pkiFile), { recursive: true })
  writeFileSync(pkiFile, JSON.stringify({ root, intermediate, leaf, expiredRoot }), { mode: 0o600 })
}

export const testPki = (): Record<'root' | 'intermediate' | 'leaf' | 'expiredRoot', Issued> =>
  JSON.parse(readFileSync(pkiFile, 'utf8'))

export function testChain(): Chain {
  const { leaf, intermediate, root } = testPki()
  return [leaf, intermediate, root]
}

/** 手元の Edge Function に渡す Apple の設定 */
export function appleEnv() {
  const { root, expiredRoot } = testPki()
  return { APPLE_ROOT_CERTS: `${root.cert},${expiredRoot.cert}`, APPLE_BUNDLE_ID: BUNDLE_ID }
}

const base64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Apple と同じ形の署名つきの文字列を作る */
export function signJws(payload: object, chain: Chain = testChain(), key: string = chain[0].key): string {
  const input = `${base64url({ alg: 'ES256', x5c: chain.map((c) => c.cert) })}.${base64url(payload)}`
  const signature = sign('sha256', Buffer.from(input), {
    key: createPrivateKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'pkcs8' }),
    dsaEncoding: 'ieee-p1363',
  })
  return `${input}.${signature.toString('base64url')}`
}

export function transactionPayload(fields: { productId: string; appAccountToken: string; [name: string]: unknown }) {
  return {
    transactionId: randomUUID(),
    bundleId: BUNDLE_ID,
    environment: 'Production',
    quantity: 1,
    type: 'Consumable',
    signedDate: Date.now(),
    ...fields,
  }
}

export function notificationPayload(
  notificationType: string,
  signedTransactionInfo: string,
  data: Record<string, unknown> = {},
) {
  return {
    notificationType,
    notificationUUID: randomUUID(),
    data: { bundleId: BUNDLE_ID, environment: 'Production', signedTransactionInfo, ...data },
    signedDate: Date.now(),
  }
}

// POST /transaction { productId, appAccountToken } → { transaction }
// POST /notification { notificationType, transaction } → { signedPayload }
const routes: Record<string, (body: any) => object> = {
  '/transaction': ({ productId, appAccountToken }) => ({
    transaction: signJws(transactionPayload({ productId, appAccountToken })),
  }),
  '/notification': ({ notificationType, transaction }) => ({
    signedPayload: signJws(notificationPayload(notificationType, transaction)),
  }),
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader('Access-Control-Allow-Headers', 'content-type')
    if (request.method === 'OPTIONS') return void response.end()
    const route = request.method === 'POST' ? routes[request.url!] : undefined
    if (!route) return void response.writeHead(404).end()
    try {
      const chunks = await request.toArray()
      const result = route(JSON.parse(Buffer.concat(chunks).toString()))
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
    } catch (error) {
      console.error(error)
      response.writeHead(500).end(String(error))
    }
  }).listen(8787, '127.0.0.1', () => console.log('App Store の代役: http://127.0.0.1:8787'))
}
