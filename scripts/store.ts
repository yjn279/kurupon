// @peculiar/x509 より先に読み込む
import 'reflect-metadata'
import * as x509 from '@peculiar/x509'
import {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Recipe } from '../supabase/functions/_shared/recipe/format.ts'

// 手元だけで使う Apple と Claude API の代役。試験用の認証局と鍵はその場で作る。
// startStore はメモリに持ち、npm run server は別のプロセスで動く代役のために、git に入らない場所に置く
const pkiFile = resolve(dirname(fileURLToPath(import.meta.url)), '../supabase/.temp/apple-test.json')

export const KeyUsageFlags = x509.KeyUsageFlags
const BUNDLE_ID = 'com.yjn279.kurupon'
const TEAM_ID = 'TESTTEAM01'
const KEY_ID = 'TESTKEY001'
const PORT = 8787
// Edge Function のコンテナから、この代役に届く宛先
const CONTAINER_URL = `http://host.docker.internal:${PORT}`
const ANTHROPIC_KEY = 'test-anthropic-key'
export const LEAF_MARK = '1.2.840.113635.100.6.11.1'
export const INTERMEDIATE_MARK = '1.2.840.113635.100.6.2.1'

/** cert は DER、key は PKCS#8 の base64 */
type Issued = { cert: string; key: string }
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
  const subject = `CN=Kurupon Test ${name}`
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

async function generateTestPki() {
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
  return { root, intermediate, leaf, expiredRoot, signInKey }
}

export async function createTestPki() {
  mkdirSync(dirname(pkiFile), { recursive: true })
  writeFileSync(pkiFile, JSON.stringify(await generateTestPki()), { mode: 0o600 })
}

/** startStore が作った物 */
let generated: Awaited<ReturnType<typeof generateTestPki>> | undefined

export const testPki = (): Awaited<ReturnType<typeof generateTestPki>> =>
  generated ?? JSON.parse(readFileSync(pkiFile, 'utf8'))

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

// identity token に署名する鍵。起動ごとに作る
let identityKeys: { publicKey: KeyObject; privateKey: KeyObject } | undefined
const identityKey = () => (identityKeys ??= generateKeyPairSync('rsa', { modulusLength: 2048 }))
const IDENTITY_KID = 'TESTIDENTITY'

/**
 * Apple が端末に返すのと同じ形の identity token。claims で中身を差し替え、値が undefined の項目は入れない。
 * alg が none か HS256 の物と、別の鍵で署名した物も作れる
 */
export function identityToken(
  claims: Record<string, unknown>,
  { key = identityKey().privateKey, alg = 'RS256', kid = IDENTITY_KID } = {},
) {
  const now = Math.floor(Date.now() / 1000)
  const payload = { iss: 'https://appleid.apple.com', aud: BUNDLE_ID, iat: now, exp: now + 600, ...claims }
  const input = `${base64url({ alg, kid })}.${base64url(payload)}`
  const publicPem = () => identityKey().publicKey.export({ format: 'pem', type: 'spki' })
  const signature =
    alg === 'none'
      ? ''
      : alg === 'HS256'
        ? createHmac('sha256', publicPem()).update(input).digest('base64url')
        : sign('sha256', Buffer.from(input), key).toString('base64url')
  return `${input}.${signature}`
}

const held = new Map<string, () => Promise<void>>()

/** 次に release するまで、その受け口の返事を止める。arrived は依頼が届くと終わる */
export function hold(route: 'GET /auth/keys' | 'POST /auth/token' | 'POST /auth/revoke' | 'POST /v1/messages') {
  const arrived = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  held.set(route, () => {
    arrived.resolve()
    return released.promise
  })
  return {
    arrived: arrived.promise,
    release: () => {
      held.delete(route)
      released.resolve()
    },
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

// 代役の Claude API が作る品。言葉に合う題材が無ければ、言葉ごとに題材と色を選ぶ
export const DESIGNS: { word: string; name: string; recipe: Recipe }[] = [
  {
    word: 'たこ',
    name: 'たこ舟',
    recipe: JSON.parse(
      '{"v":3,"paint":[{"id":"wood","ink":"custard"},{"id":"dough","ink":"toast"},{"id":"sauce","ink":"caramel","finish":"gloss"},{"id":"mayo","ink":"ivory","finish":"gloss"},{"id":"g","ink":"green"},{"id":"pick","ink":"red","finish":"gloss"}],"groups":[{"id":"fall","p":[42,15,12],"r":[8,0,-32]}],"parts":[{"k":"box","d":[90,6,52,3,1.5],"c":"wood","p":[-3,3,0]},{"k":"box","d":[90,11,5,4,1.5],"c":"wood","p":[-3,9,24]},{"k":"box","d":[90,15,5,4,1.5],"c":"wood","p":[-3,11,-24]},{"k":"box","d":[5,13,48,2,1.5],"c":"wood","p":[-46,10,0]},{"k":"cut","d":[5,1,-2,0,2,0,3,10,-1,12],"c":"wood","p":[40,5,-18]},{"k":"ball","d":[25,23,25],"c":"dough","p":[-31,17,10]},{"k":"ball","d":[21,11,21],"c":"sauce","p":[-31,24.6,10]},{"k":"ball","d":[25,23,25],"c":"dough","p":[-5,17,10]},{"k":"ball","d":[21,11,21],"c":"sauce","p":[-5,24.6,10]},{"k":"ball","d":[25,23,25],"c":"dough","p":[21,17,10]},{"k":"ball","d":[21,11,21],"c":"sauce","p":[21,24.6,10]},{"k":"ball","d":[25,23,25],"c":"dough","p":[-31,17,-12]},{"k":"ball","d":[21,11,21],"c":"sauce","p":[-31,24.6,-12]},{"k":"ball","d":[25,23,25],"c":"dough","p":[-5,17,-12]},{"k":"ball","d":[21,11,21],"c":"sauce","p":[-5,24.6,-12]},{"k":"ball","d":[25,23,25],"c":"dough","p":[21,17,-12]},{"k":"ball","d":[21,11,21],"c":"sauce","p":[21,24.6,-12]},{"k":"tube","d":[2.6,-40,26,10,-34,29,13,-30,27,8,-24,29,12,-21,26,9],"c":"mayo"},{"k":"tube","d":[2.6,-14,26,10,-8,29,13,-4,27,8,2,29,12,5,26,9],"c":"mayo"},{"k":"tube","d":[2.6,12,26,10,18,29,13,22,27,8,28,29,12,31,26,9],"c":"mayo"},{"k":"tube","d":[2.6,-40,26,-12,-33,29,-9,-28,27,-14,-21,27,-11],"c":"mayo"},{"k":"tube","d":[2.6,-14,26,-12,-7,29,-9,-2,27,-14,5,27,-11],"c":"mayo"},{"k":"tube","d":[2.6,12,26,-12,19,29,-9,24,27,-14,31,27,-11],"c":"mayo"},{"k":"box","d":[3,1.5,3,0.5,0.3],"c":"g","p":[-33,30,8],"r":[0,20,0]},{"k":"box","d":[3,1.5,3,0.5,0.3],"c":"g","p":[-2,30,12],"r":[0,50,0]},{"k":"box","d":[3,1.5,3,0.5,0.3],"c":"g","p":[20,30,6],"r":[0,35,0]},{"k":"box","d":[3,1.5,3,0.5,0.3],"c":"g","p":[-8,30,-13]},{"k":"box","d":[3,1.5,3,0.5,0.3],"c":"g","p":[24,30,-9],"r":[0,60,0]},{"k":"ball","d":[24,22,24],"c":"dough","g":"fall"},{"k":"ball","d":[20,11,20],"c":"sauce","p":[0,7.6,0],"g":"fall"},{"k":"tube","d":[2.5,-7,8,9,-1,12,7,3,9,10,8,9,6],"c":"mayo","g":"fall"},{"k":"box","d":[3,1.5,3,0.5,0.3],"c":"g","p":[0,12,3],"r":[0,30,0],"g":"fall"},{"k":"tube","d":[1.6,-44,16,4,-22,48,4],"c":"pick"},{"k":"ball","c":"g","d":[3,1,1.7],"p":[-27,29.3,8],"r":[0,40,0]},{"k":"ball","c":"g","d":[2,1.2,2],"p":[-36,29,13]},{"k":"ball","c":"g","d":[3,1,1.7],"p":[-1,29.3,8],"r":[0,40,0]},{"k":"ball","c":"g","d":[2,1.2,2],"p":[-10,29,13]},{"k":"ball","c":"g","d":[3,1,1.7],"p":[25,29.3,8],"r":[0,40,0]},{"k":"ball","c":"g","d":[2,1.2,2],"p":[16,29,13]},{"k":"ball","c":"g","d":[3,1,1.7],"p":[-27,29.3,-14],"r":[0,40,0]},{"k":"ball","c":"g","d":[2,1.2,2],"p":[-36,29,-9]},{"k":"ball","c":"g","d":[3,1,1.7],"p":[-1,29.3,-14],"r":[0,40,0]},{"k":"ball","c":"g","d":[2,1.2,2],"p":[-10,29,-9]},{"k":"ball","c":"g","d":[3,1,1.7],"p":[25,29.3,-14],"r":[0,40,0]},{"k":"ball","c":"g","d":[2,1.2,2],"p":[16,29,-9]}],"yaw":20,"pitch":34,"acts":[{"do":"swing","g":["fall"],"r":[0,0,-20],"p":[3,-3,0]}]}',
    ),
  },
  {
    word: '扇風',
    name: '首ふり扇風機',
    recipe: JSON.parse(
      '{"v":3,"paint":[{"id":"body","ink":"mint","finish":"gloss"},{"id":"w","ink":"snow"},{"id":"blade","ink":"ice","finish":"clear"},{"id":"s","ink":"steel","finish":"metal"},{"id":"k","ink":"ink"},{"id":"knob","ink":"red","finish":"gloss"}],"groups":[{"id":"head","p":[0,68,4],"r":[8,-18,7]},{"id":"fan","p":[-3.4,66.54,14.36],"r":[8,-18,7]}],"parts":[{"k":"turn","d":[0,0,27,0,29,3,27,9,18,13,8,15,0,15],"c":"body"},{"k":"cone","d":[4,4,4,1],"c":"w","p":[-10,11,22],"r":[65,0,0]},{"k":"cone","d":[4,4,4,1],"c":"w","p":[0,11,24],"r":[65,0,0]},{"k":"cone","d":[4,4,4,1],"c":"knob","p":[10,11,22],"r":[65,0,0]},{"k":"cone","d":[6,4.5,40,1],"c":"body","p":[0,33,-2]},{"k":"cone","d":[7,7,5,1.5],"c":"s","p":[0,49,-2]},{"k":"ball","d":[24,24,30],"c":"body","g":"head","p":[0,0,-8]},{"k":"cone","d":[4,4,8,2],"c":"s","g":"head","p":[0,13,-10]},{"k":"ball","d":[14,28,4],"c":"blade","g":"fan","p":[0,13,0]},{"k":"ball","d":[14,28,4],"c":"blade","g":"fan","p":[11.3,-6.5,0],"r":[0,0,-120]},{"k":"ball","d":[14,28,4],"c":"blade","g":"fan","p":[-11.3,-6.5,0],"r":[0,0,120]},{"k":"hoop","d":[32,1.8],"c":"s","g":"head","p":[0,0,17],"r":[90,0,0]},{"k":"hoop","d":[21,1],"c":"s","g":"head","p":[0,0,21],"r":[90,0,0]},{"k":"hoop","d":[32,1.8],"c":"s","g":"head","p":[0,0,6],"r":[90,0,0]},{"k":"tube","d":[1,0,7,23,0,20,21.5,0,32,17],"c":"s","g":"head"},{"k":"tube","d":[1,6,3.5,23,17,10,21.5,28,16,17],"c":"s","g":"head"},{"k":"tube","d":[1,6,-3.5,23,17,-10,21.5,28,-16,17],"c":"s","g":"head"},{"k":"tube","d":[1,0,-7,23,0,-20,21.5,0,-32,17],"c":"s","g":"head"},{"k":"tube","d":[1,-6,-3.5,23,-17,-10,21.5,-28,-16,17],"c":"s","g":"head"},{"k":"tube","d":[1,-6,3.5,23,-17,10,21.5,-28,16,17],"c":"s","g":"head"},{"k":"tube","d":[1.2,0,32,17,0,33,12,0,32,6],"c":"s","g":"head","rep":[0]},{"k":"cone","d":[8,8,4,1.5],"c":"body","g":"head","p":[0,0,23],"r":[90,0,0]},{"k":"tube","d":[1.6,-14,6,-22,-35,2,-18,-46,1.6,4,-34,1.6,26,-12,1.6,34],"c":"k"},{"k":"box","d":[9,7,11,2,1],"c":"k","p":[-7,3.5,35],"r":[0,20,0]},{"k":"tube","d":[1,-3,3,40,0,3,45],"c":"s","p":[0,0,0]},{"k":"hoop","c":"w","d":[6,0.7],"p":[0,0,25],"g":"head","r":[90,0,0]},{"k":"cone","c":"s","d":[2,2,1,0.4],"p":[0,0,25.3],"g":"head","r":[90,0,0]},{"k":"box","c":"k","d":[2.8,0.6,0.2,0.27,0.08],"p":[0,0,25.8],"g":"head","r":[0,0,35]}],"yaw":12,"pitch":14,"acts":[{"do":"spin","g":["fan"],"r":[0,0,1]}]}',
    ),
  },
  {
    word: 'ラッコ',
    name: '昼寝ラッコ',
    recipe: JSON.parse(
      '{"v":3,"paint":[{"id":"sea","ink":"aqua","finish":"clear"},{"id":"fur","ink":"chestnut"},{"id":"w","ink":"ivory"},{"id":"k","ink":"ink"},{"id":"nose","ink":"ink","finish":"gloss"},{"id":"shell","ink":"pink","finish":"gloss"},{"id":"drop","ink":"ice","finish":"clear"},{"id":"pink","ink":"peach"},{"id":"foot","ink":"coffee"}],"groups":[{"id":"head","p":[-29,37,3],"r":[0,14,10]}],"parts":[{"k":"box","d":[108,10,66,5,4],"c":"sea","p":[0,5,0]},{"k":"hoop","d":[9,1.3,200],"c":"w","p":[-36,10.5,21]},{"k":"hoop","d":[7,1.3,200],"c":"w","p":[38,10.5,22],"r":[0,160,0]},{"k":"ball","d":[76,30,40],"c":"fur","p":[5,22,0]},{"k":"ball","d":[46,14,28],"c":"w","p":[6,33,5]},{"k":"tube","d":[7,36,20,-2,48,17,0,52,24,4],"c":"fur"},{"k":"ball","d":[12,21,20],"c":"foot","p":[50,30,9],"r":[0,0,-35]},{"k":"ball","d":[12,21,20],"c":"foot","p":[47,29,-9],"r":[0,0,-20]},{"k":"ball","d":[41,36,36],"c":"fur","g":"head"},{"k":"ball","d":[32,27,16],"c":"w","g":"head","p":[0,-2,13]},{"k":"ball","d":[9,9,7],"c":"fur","g":"head","p":[-16,13,0],"rep":[2,32,0,0]},{"k":"tube","d":[0.8,-11,4,20,-8,3,20.7,-5,4,20],"c":"k","g":"head"},{"k":"tube","d":[0.8,5,4,20,8,3,20.7,11,4,20],"c":"k","g":"head"},{"k":"ball","d":[8,6,5],"c":"nose","g":"head","p":[0,-2,21.5]},{"k":"tube","d":[0.8,-5,-9,20,-2,-7,21,0,-5,22,2,-7,21,5,-9,20],"c":"k","g":"head","role":"print"},{"k":"tube","d":[6,-16,33,13,-8,32,24,-2,42,24],"c":"fur"},{"k":"tube","d":[6,14,31,14,14,44,22,9,52,23],"c":"fur"},{"k":"ball","d":[24,9,18],"c":"shell","p":[3,39,23]},{"k":"tube","d":[0.7,-7,39.2,28.1,-2.5,39.2,31.1,3,39.2,32.2,8.5,39.2,31.1,13,39.2,28.1],"c":"k","role":"print"},{"k":"ball","d":[15,11,11],"c":"shell","p":[7,57,23],"r":[0,0,28]},{"k":"tube","d":[0.8,1,56,28,6,60,29,12,59,28],"c":"w"},{"k":"ball","d":[7,9,7],"c":"drop","p":[-47,14,25]},{"k":"ball","d":[5,6,5],"c":"drop","p":[46,12.5,27]},{"k":"ball","c":"pink","d":[6,3,2.4],"p":[12,-3,18.5],"g":"head","rep":[0],"r":[0,26,0]}],"yaw":15,"pitch":26,"acts":[{"do":"swing","g":["head"],"r":[0,0,10]}]}',
    ),
  },
  {
    word: 'ポスト',
    name: '赤いポスト',
    recipe: JSON.parse(
      '{"v":3,"paint":[{"id":"r","ink":"red","finish":"gloss"},{"id":"k","ink":"coal"},{"id":"w","ink":"snow"},{"id":"s","ink":"steel","finish":"metal"},{"id":"lamp","ink":"lemon","finish":"gloss"}],"groups":[{"id":"mail","p":[10,66,35],"r":[0,0,-14]}],"parts":[{"k":"cone","d":[24,23,8,2],"c":"k","p":[0,4,0]},{"k":"cone","d":[15,14,18,2],"c":"r","p":[0,16,0]},{"k":"box","d":[52,62,40,12,4],"c":"r","p":[0,55,0]},{"k":"box","d":[60,11,48,5,3],"c":"r","p":[0,90,0]},{"k":"box","d":[52,7,40,3,3],"c":"r","p":[0,98,0]},{"k":"box","d":[38,11,4,4,1],"c":"r","p":[0,73,21]},{"k":"box","d":[29,4,2,2,0.5],"c":"k","p":[0,72,23],"role":"print"},{"k":"box","d":[42,4,9,2,1],"c":"r","p":[0,80,23],"r":[12,0,0]},{"k":"box","d":[34,30,3,5,1],"c":"r","p":[0,45,20.5]},{"k":"box","d":[20,11,1,2,0.3],"c":"w","p":[-2,49,22.5],"role":"print"},{"k":"text","text":"〒","d":[9,9],"c":"r","p":[-2,49,23.2],"role":"print"},{"k":"ball","d":[5,5,4],"c":"k","p":[11,37,22]},{"k":"tube","d":[0.6,-10,39,22.5,8,39,22.5],"c":"k","role":"print"},{"k":"box","d":[24,16,2.5,1.5,0.5],"c":"w","g":"mail","p":[0,8,-1]},{"k":"tube","d":[0.7,-11,15,0.8,0,7,0.8,11,15,0.8],"c":"k","g":"mail","role":"print"},{"k":"box","d":[5,5,1,1,0.2],"c":"r","g":"mail","p":[0,6,1],"role":"print"},{"k":"cone","d":[2.2,2.2,2,0.6],"c":"s","p":[13,54,22.5],"r":[90,0,0],"rep":[0]},{"k":"ball","d":[9,8,9],"c":"lamp","p":[0,104,0]},{"k":"box","c":"k","d":[2.8,0.65,0.25,0.28,0.1],"p":[13,54,23.6],"r":[0,0,25]},{"k":"box","c":"s","d":[2,6,2,0.9,0.5],"p":[-15,38,22],"rep":[2,0,12,0]}],"yaw":21,"pitch":13,"acts":[{"do":"swing","g":["mail"],"p":[0,0,-6]}]}',
    ),
  },
]

/** 品ごとの色の候補。白と黒は、顔と細部に使うので変えない */
const COLORS = ['azure', 'blue', 'mint', 'leaf', 'red', 'lemon', 'aqua', 'violet', 'orange', 'pink'] as const

/** 舟、外装、水面の色だけを替える */
export const recolor = (recipe: Recipe, ink: (typeof COLORS)[number]): Recipe => ({
  ...recipe,
  paint: recipe.paint.map((paint) =>
    ['wood', 'body', 'sea', 'r'].includes(paint.id) ? { ...paint, ink } : paint,
  ),
})

/** 同じ言葉には同じ品。印は品名と題材の選び方に使わない */
export function answerFor(words: string): { name: string; recipe: Recipe } {
  const subject = words.replace(/\[[^\]]*\]/g, '').trim()
  const digest = createHash('sha256').update(subject).digest()
  const matched = DESIGNS.find((design) => subject.includes(design.word))
  const design = matched ?? DESIGNS[digest[0] % DESIGNS.length]
  // 題材を言い当てた言葉は元の色のまま。ほかは、いちばん大きい色を使っていない色に替える
  const unused = COLORS.filter((ink) => design.recipe.paint.every((paint) => paint.ink !== ink))
  const recipe = matched ? design.recipe : recolor(design.recipe, unused[digest[1] % unused.length])
  return { name: [...subject].slice(0, 20).join('') || design.name, recipe }
}

/** 直す依頼の答え。品名はそのままで、設計図の最初の色を替える。仕掛けの無い設計図には足す */
export function editFor({ name, recipe }: { name: string; recipe: Recipe }): { name: string; recipe: Recipe } {
  const { touch, stroke, acts = [{ do: 'squish' as const }], ...rest } = recipe
  const still = <Placed extends { go?: unknown }>({ go, ...placed }: Placed) => placed
  const ink = (['lemon', 'violet', 'leaf'] as const).find((ink) => recipe.paint.every((paint) => paint.ink !== ink))!
  const paint = recipe.paint.map((paint, i) => (i ? paint : { ...paint, ink }))
  return { name, recipe: { ...rest, paint, groups: rest.groups.map(still), parts: rest.parts.map(still), acts } }
}

/** 依頼に書かれた利用者の言葉。直す依頼では、今の品の後ろに置かれる */
export const saidIn = ({ messages }: { messages: { content: string | { text: string }[] }[] }) => {
  const { content } = messages.at(-1)!
  return typeof content === 'string' ? content : content.at(-1)!.text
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

/**
 * 題材決めの答え。個数は指示のとおりで、おまかせの定番は「7つ道具」のような数か6個、シークレットは1個。
 * テーマの印で、指定や決まりに合わない答えと、作れない1席を起こせる
 */
export function planFor(theme: string, system: string) {
  const marked = (mark: string) => theme.match(new RegExp(`\\[${mark}(\\d+)\\]`))?.[1]
  const subject = [...theme.replace(/\[[^\]]*\]/g, '').trim()].slice(0, 40).join('')
  const standard = Number(
    marked('定番') ?? system.match(/定番の数：(\d+)個/)?.[1] ?? subject.match(/(\d+)つ道具/)?.[1] ?? 6,
  )
  const secret = Number(marked('シークレット') ?? system.match(/シークレットの数：(\d+)個/)?.[1] ?? 1)
  const slots = Array.from({ length: standard + secret }, (_, i) => ({
    words: `${subject}の品${i + 1}`,
    secret: i >= standard,
  }))
  if (theme.includes('[重なり]')) slots[1].words = slots[0].words
  if (theme.includes('[空の題材]')) slots[1].words = ' '
  if (theme.includes('[長い題材]')) slots[1].words = 'あ'.repeat(61)
  if (theme.includes('[一席混雑]')) slots[1].words += '[一度混雑]'
  return slots
}

// 公式の /v1/messages と同じ形で答える
async function messages(body: string, request: IncomingMessage) {
  if (![request.headers['x-api-key'], request.headers.authorization].some((v) => v?.includes(ANTHROPIC_KEY))) {
    throw new Refused('invalid x-api-key', 401)
  }
  const sent = JSON.parse(body)
  asked.push(sent)
  const words = saidIn(sent)
  const { content } = sent.messages.at(-1)
  const has = (mark: string) => words.includes(mark)
  if (has('[混雑]')) throw new Refused('overloaded_error', 529)
  if (has('[残高切れ]')) throw new Refused('Your credit balance is too low to access the Anthropic API.')
  // 同じ言葉の1回目だけ答えない
  const first = () => asked.filter((body: any) => saidIn(body) === words).length === 1
  if (has('[一度混雑]') && first()) throw new Refused('overloaded_error', 529)
  if (has('[切断]')) request.socket.destroy()
  if (has('[無応答]')) await new Promise(() => {})
  if (has('[遅い]')) await new Promise((resolve) => setTimeout(resolve, 1500))

  // 答えの形で、題材決めと品作りを見分ける
  const { properties } = sent.output_config.format.schema
  const planning = 'slots' in properties
  const item = () => {
    // 直す依頼は、今の品、機械の名前、言葉の3つ。作る依頼は、機械の名前と言葉の2つ
    const made = content.length === 3 ? editFor(JSON.parse(content[0].text)) : answerFor(words)
    return {
      refused: false,
      name: has('[長い名前]') ? 'あ'.repeat(21) : made.name,
      label: has('[ラベルなし]') ? undefined : has('[ラベル外]') ? 0 : Number(words.match(/\[ラベル(\d+)\]/)?.[1] ?? properties.label.enum[0]),
      recipe: has('[形式]')
        ? { ...made.recipe, parts: [] }
        : has('[仕掛けなし]')
          ? { ...made.recipe, acts: undefined, touch: 'rock' }
          : made.recipe,
    }
  }
  const answer = has('[断る]')
    ? { refused: true }
    : planning
      ? { refused: false, slots: planFor(words, sent.system[0].text) }
      : item()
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

// GET /auth/keys は Apple の公開鍵（JWKS）と同じ形。POST /identity { sub, nonce } → { identityToken }
// POST /transaction { productId, appAccountToken } → { transaction }
// POST /notification { notificationType, transaction } → { signedPayload }
// POST /auth/token、/auth/revoke は Apple と同じ形。認可コードに [交換失敗] か [取消失敗] があれば、そこで断る
// /auth/token の id_token の sub は、認可コードの # より前
// GET /auth/revoked → 取り消したトークン
// POST /v1/messages は Claude API と同じ形。直す依頼には、受け取った品名のまま、設計図の色を替えて返す。言葉に [断る] があれば AI が断る印、[形式] があれば決まりに合わない設計図、[仕掛けなし] があれば仕掛けの無い設計図、
// [長い名前] があれば長すぎる品名、[ラベルなし] があれば小分類の無い答え、[ラベル外] があれば一覧の外の小分類、[ラベルN] はその小分類、[一度混雑] は同じ言葉の1回目だけ 529。題材決めの依頼には席の一覧を答え、[定番N]、[シークレットN] はその個数、
// [重なり]、[空の題材]、[長い題材] は決まりに合わない題材、[一席混雑] は2席目の題材に [一度混雑] を付ける。STOP_REASONS の印があればその stop_reason、[混雑] は 529、[残高切れ] は 400、[切断] は接続を切り、[無応答] は答えず、[遅い] は1.5秒待って答える
// GET /v1/messages → 受け取った依頼の本文
const routes: Record<string, (body: string, request: IncomingMessage) => object | Promise<object>> = {
  'GET /auth/keys': () => {
    const jwk = identityKey().publicKey.export({ format: 'jwk' })
    return { keys: [{ ...jwk, kid: IDENTITY_KID, alg: 'RS256', use: 'sig' }] }
  },
  'POST /identity': (body) => ({ identityToken: identityToken(JSON.parse(body)) }),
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
    // 利用者番号（sub）は、認可コードの # より前（Web の代役が付ける web: は除く）
    const sub = code.replace(/^web:/, '').split('#')[0]
    return { refresh_token: `refresh:${code}`, id_token: `${base64url({ alg: 'none' })}.${base64url({ sub })}.` }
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

const createStore = () =>
  createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader('Access-Control-Allow-Headers', 'content-type')
    if (request.method === 'OPTIONS') return void response.end()
    const key = `${request.method} ${request.url}`
    const route = routes[key]
    if (!route) return void response.writeHead(404).end()
    try {
      const body = Buffer.concat(await request.toArray()).toString()
      await held.get(key)?.()
      const result = await route(body, request)
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
    } catch (error) {
      console.error(error)
      response.writeHead(error instanceof Refused ? error.status : 500).end(String(error))
    }
  })

/** 代役を空いている番地で起動する。vars は、手元の workerd のサーバーが代役を Apple と Claude API として使う設定 */
export async function startStore() {
  generated = await generateTestPki()
  const { APPLE_ROOT_CERTS, APPLE_BUNDLE_ID } = appleEnv()
  const server = createStore()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    vars: {
      APPLE_ROOT_CERTS,
      APPLE_BUNDLE_ID,
      APPLE_ID_URL: url,
      APPLE_TEAM_ID: TEAM_ID,
      APPLE_KEY_ID: KEY_ID,
      APPLE_PRIVATE_KEY: generated.signInKey,
      ANTHROPIC_API_KEY: ANTHROPIC_KEY,
      ANTHROPIC_BASE_URL: url,
      OPERATOR_KEY: 'test-operator-key',
    },
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Edge Function のコンテナからも届くように、全部の接続元で待つ
  createStore().listen(PORT, () => console.log(`代役: http://127.0.0.1:${PORT}`))
}
