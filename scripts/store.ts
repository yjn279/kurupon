// @peculiar/x509 より先に読み込む
import 'reflect-metadata'
import * as x509 from '@peculiar/x509'
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Recipe } from '../supabase/functions/_shared/recipe/format.ts'

// 手元だけで使う Apple と Claude API の代役。試験用の認証局と鍵は npm run server が毎回作り、git に入らない場所に置く
const pkiFile = resolve(dirname(fileURLToPath(import.meta.url)), '../supabase/.temp/apple-test.json')

export const KeyUsageFlags = x509.KeyUsageFlags
export const BUNDLE_ID = 'app.kurupoka'
const TEAM_ID = 'TESTTEAM01'
const KEY_ID = 'TESTKEY001'
const PORT = 8787
// Edge Function のコンテナから、この代役に届く宛先
const CONTAINER_URL = `http://host.docker.internal:${PORT}`
const ANTHROPIC_KEY = 'test-anthropic-key'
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
  // Sign in with Apple の秘密鍵。Apple が渡す物と同じ PEM
  const signInKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString()
  mkdirSync(dirname(pkiFile), { recursive: true })
  writeFileSync(pkiFile, JSON.stringify({ root, intermediate, leaf, expiredRoot, signInKey }), { mode: 0o600 })
}

export const testPki = (): Record<'root' | 'intermediate' | 'leaf' | 'expiredRoot', Issued> & { signInKey: string } =>
  JSON.parse(readFileSync(pkiFile, 'utf8'))

export function testChain(): Chain {
  const { leaf, intermediate, root } = testPki()
  return [leaf, intermediate, root]
}

/** 手元の Edge Function に渡す Apple の設定 */
export function appleEnv() {
  const { root, expiredRoot, signInKey } = testPki()
  return {
    APPLE_ROOT_CERTS: `${root.cert},${expiredRoot.cert}`,
    APPLE_BUNDLE_ID: BUNDLE_ID,
    APPLE_TEAM_ID: TEAM_ID,
    APPLE_KEY_ID: KEY_ID,
    // 設定ファイルでは、改行を含む値を引用符で囲んで \n と書く
    APPLE_PRIVATE_KEY: JSON.stringify(signInKey),
    APPLE_ID_URL: CONTAINER_URL,
  }
}

/** 手元の Edge Function に渡す Claude API の設定 */
export function anthropicEnv() {
  return { ANTHROPIC_API_KEY: ANTHROPIC_KEY, ANTHROPIC_BASE_URL: CONTAINER_URL }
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

// Apple の認可の受け口に届く client_secret を確かめる
function checkClient(form: URLSearchParams) {
  const [header, claims, signature] = (form.get('client_secret') ?? '').split('.')
  const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())
  const key = { key: createPublicKey(testPki().signInKey), dsaEncoding: 'ieee-p1363' as const }
  if (!signature || !verify('sha256', Buffer.from(`${header}.${claims}`), key, Buffer.from(signature, 'base64url'))) {
    throw new Refused('client_secret の署名')
  }
  const { iss, sub, aud, exp } = decode(claims)
  const valid =
    decode(header).kid === KEY_ID &&
    iss === TEAM_ID &&
    sub === BUNDLE_ID &&
    form.get('client_id') === BUNDLE_ID &&
    aud === 'https://appleid.apple.com' &&
    exp * 1000 > Date.now()
  if (!valid) throw new Refused('client_secret の中身')
}

class Refused extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

const revoked: string[] = []

/** 代役の Claude API が作る、決まった設計図 */
export const SAMPLE_RECIPE: Recipe = {
  v: 2,
  touch: 'hop',
  paint: [
    { id: 'body', ink: 'lime' },
    { id: 'eye', ink: 'ink' },
  ],
  groups: [],
  parts: [
    { k: 'ball', c: 'body', d: [70, 46, 56], p: [0, 23, 0] },
    { k: 'ball', c: 'eye', d: [9, 4, 3], p: [13, 32, 26], rep: [0] },
  ],
}

// 言葉の印と、その stop_reason
const STOP_REASONS = {
  '[refusal]': 'refusal',
  '[max_tokens]': 'max_tokens',
  '[context]': 'model_context_window_exceeded',
  '[schema]': 'schema_enforcement_failed',
  '[pause]': 'pause_turn',
}

/** 受け取った依頼の本文 */
const asked: unknown[] = []

// 公式の /v1/messages と同じ形で答える
async function messages(body: string, request: IncomingMessage) {
  if (![request.headers['x-api-key'], request.headers.authorization].some((v) => v?.includes(ANTHROPIC_KEY))) {
    throw new Refused('invalid x-api-key', 401)
  }
  const sent = JSON.parse(body)
  asked.push(sent)
  const words: string = sent.messages.at(-1).content
  const has = (mark: string) => words.includes(mark)
  if (has('[混雑]')) throw new Refused('overloaded_error', 529)
  if (has('[切断]')) request.socket.destroy()
  if (has('[無応答]')) await new Promise(() => {})

  const answer = has('[断る]')
    ? { refused: true }
    : {
        refused: false,
        name: has('[長い名前]') ? 'あ'.repeat(21) : 'ねぼけガエル',
        recipe: has('[形式]') ? { ...SAMPLE_RECIPE, parts: [] } : SAMPLE_RECIPE,
      }
  const stop = Object.entries(STOP_REASONS).find(([mark]) => has(mark))?.[1]
  return {
    id: `msg_${randomUUID()}`,
    type: 'message',
    role: 'assistant',
    model: sent.model,
    content: [
      { type: 'thinking', thinking: '', signature: 'test' },
      { type: 'text', text: JSON.stringify(answer) },
    ],
    stop_reason: stop ?? 'end_turn',
    usage: { input_tokens: 1, output_tokens: 1 },
  }
}

// POST /transaction { productId, appAccountToken } → { transaction }
// POST /notification { notificationType, transaction } → { signedPayload }
// POST /auth/token、/auth/revoke は Apple と同じ形。認可コードに [交換失敗] か [取消失敗] があれば、そこで断る
// GET /auth/revoked → 取り消したトークン
// POST /v1/messages は Claude API と同じ形。言葉に [断る] があれば AI が断る印、[形式] があれば決まりに合わない設計図、
// [長い名前] があれば長すぎる品名、STOP_REASONS の印があればその stop_reason、[混雑] は 529、[切断] は接続を切り、[無応答] は答えない
// GET /v1/messages → 受け取った依頼の本文
const routes: Record<string, (body: string, request: IncomingMessage) => object | Promise<object>> = {
  'POST /v1/messages': messages,
  'GET /v1/messages': () => asked,
  'POST /transaction': (body) => {
    const { productId, appAccountToken } = JSON.parse(body)
    return { transaction: signJws(transactionPayload({ productId, appAccountToken })) }
  },
  'POST /notification': (body) => {
    const { notificationType, transaction } = JSON.parse(body)
    return { signedPayload: signJws(notificationPayload(notificationType, transaction)) }
  },
  'POST /auth/token': (body) => {
    const form = new URLSearchParams(body)
    checkClient(form)
    const code = form.get('code')
    if (form.get('grant_type') !== 'authorization_code' || !code || code.includes('[交換失敗]')) {
      throw new Refused('invalid_grant')
    }
    return { refresh_token: `refresh:${code}` }
  },
  'POST /auth/revoke': (body) => {
    const form = new URLSearchParams(body)
    checkClient(form)
    const token = form.get('token')
    if (!token || token.includes('[取消失敗]')) throw new Refused('invalid_request')
    revoked.push(token)
    return {}
  },
  'GET /auth/revoked': () => revoked,
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Edge Function のコンテナからも届くように、全部の接続元で待つ
  createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader('Access-Control-Allow-Headers', 'content-type')
    if (request.method === 'OPTIONS') return void response.end()
    const route = routes[`${request.method} ${request.url}`]
    if (!route) return void response.writeHead(404).end()
    try {
      const result = await route(Buffer.concat(await request.toArray()).toString(), request)
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
    } catch (error) {
      console.error(error)
      response.writeHead(error instanceof Refused ? error.status : 500).end(String(error))
    }
  }).listen(PORT, () => console.log(`代役: http://127.0.0.1:${PORT}`))
}
