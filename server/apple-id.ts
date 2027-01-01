// Sign in with Apple。identity token の確かめと、退会の時の許可の取り消し
import { createRemoteJWKSet, decodeJwt, errors, importPKCS8, jwtVerify, SignJWT } from 'jose'
import { requireEnv } from './env.ts'
import { ApiError } from './errors.ts'

const ISSUER = 'https://appleid.apple.com'

/** Apple の公開鍵。取得した鍵は覚えておき、知らない鍵の ID が来たら取り直す */
export const appleKeys = (env: Env) =>
  createRemoteJWKSet(new URL(`${requireEnv(env, 'APPLE_ID_URL').APPLE_ID_URL}/auth/keys`))

// トークンが悪い時の失敗。ほかの失敗（公開鍵が取れないなど）は、サーバーの失敗にする
const REFUSED = [
  errors.JWTClaimValidationFailed,
  errors.JWTExpired,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JWKSNoMatchingKey,
  // 鍵の番号の無いトークン
  errors.JWKSMultipleMatchingKeys,
  // 知らない必須の項目（crit）があるトークン
  errors.JOSENotSupported,
  errors.JOSEAlgNotAllowed,
]

/** 署名、発行者、宛先（バンドル ID）、期限を確かめて、Apple の利用者番号と nonce を返す */
export async function verifyIdentity(env: Env, keys: ReturnType<typeof appleKeys>, token: string) {
  const { APPLE_BUNDLE_ID } = requireEnv(env, 'APPLE_BUNDLE_ID')
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: ISSUER,
      audience: APPLE_BUNDLE_ID,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub', 'nonce'],
    })
    const { sub, nonce } = payload
    if (typeof sub !== 'string' || !sub || typeof nonce !== 'string') throw new ApiError('apple_invalid')
    return { sub, nonce }
  } catch (error) {
    const refused = REFUSED.find((type) => error instanceof type)
    if (!refused) throw error
    // 中身にはメールなどが入るので、理由の種類と項目名だけを記録する
    const { code, claim } = error as errors.JWTClaimValidationFailed
    console.warn(`identity token を断りました: ${code} ${claim ?? ''}`)
    throw new ApiError('apple_invalid')
  }
}

/**
 * サインインの許可を取り消す。認可コードは、アプリが直前の Apple の確認で受け取った物。
 * subject は退会する利用者の番号で、別の Apple の口座の認可コードなら取り消さずに投げる
 */
export async function revokeAppleSignIn(env: Env, authorizationCode: string, subject: string) {
  const { APPLE_ID_URL, APPLE_BUNDLE_ID, APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY } = requireEnv(
    env,
    'APPLE_ID_URL',
    'APPLE_BUNDLE_ID',
    'APPLE_TEAM_ID',
    'APPLE_KEY_ID',
    'APPLE_PRIVATE_KEY',
  )
  const clientSecret = await new SignJWT()
    .setProtectedHeader({ alg: 'ES256', kid: APPLE_KEY_ID })
    .setIssuer(APPLE_TEAM_ID)
    .setSubject(APPLE_BUNDLE_ID)
    .setAudience(ISSUER)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(await importPKCS8(APPLE_PRIVATE_KEY, 'ES256'))

  const post = async (path: string, fields: Record<string, string>) => {
    const response = await fetch(`${APPLE_ID_URL}${path}`, {
      method: 'POST',
      body: new URLSearchParams({ client_id: APPLE_BUNDLE_ID, client_secret: clientSecret, ...fields }),
    })
    if (!response.ok) throw new Error(`Apple ${path}: ${response.status} ${await response.text()}`)
    return response
  }

  const exchanged = await post('/auth/token', { grant_type: 'authorization_code', code: authorizationCode })
  // id_token は Apple から直接受け取るので、署名は確かめない
  const { refresh_token, id_token } = await exchanged.json<{ refresh_token?: string; id_token?: string }>()
  if (!refresh_token || !id_token) throw new Error('Apple /auth/token: refresh_token か id_token が無い')
  if (decodeJwt(id_token).sub !== subject) throw new Error('別の Apple の口座の認可コード')
  await post('/auth/revoke', { token: refresh_token, token_type_hint: 'refresh_token' })
}
