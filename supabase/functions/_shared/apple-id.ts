import { decodeJwt, importPKCS8, SignJWT } from 'npm:jose@6.3.1'
import { requireEnv } from './env.ts'

const env = requireEnv('APPLE_BUNDLE_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY', 'APPLE_ID_URL')

const clientSecret = async () =>
  new SignJWT()
    .setProtectedHeader({ alg: 'ES256', kid: env.APPLE_KEY_ID })
    .setIssuer(env.APPLE_TEAM_ID)
    .setSubject(env.APPLE_BUNDLE_ID)
    .setAudience('https://appleid.apple.com')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(await importPKCS8(env.APPLE_PRIVATE_KEY, 'ES256'))

async function post(path: string, fields: Record<string, string>): Promise<Response> {
  const response = await fetch(`${env.APPLE_ID_URL}${path}`, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.APPLE_BUNDLE_ID,
      client_secret: await clientSecret(),
      ...fields,
    }),
  })
  if (!response.ok) throw new Error(`Apple ${path}: ${response.status} ${await response.text()}`)
  return response
}

/**
 * サインインの許可を取り消す。認可コードは、アプリが直前の Apple の確認で受け取った物。
 * subjects は退会する利用者の番号で、別の Apple の口座の認可コードなら取り消さずに投げる
 */
export async function revokeAppleSignIn(authorizationCode: string, subjects: string[]) {
  const exchanged = await post('/auth/token', { grant_type: 'authorization_code', code: authorizationCode })
  // id_token は Apple から直接受け取るので、署名は確かめない
  const { refresh_token, id_token } = await exchanged.json()
  if (!refresh_token || !id_token) throw new Error('Apple /auth/token: refresh_token か id_token が無い')
  const { sub } = decodeJwt(id_token)
  if (!sub || !subjects.includes(sub)) throw new Error('別の Apple の口座の認可コード')
  await post('/auth/revoke', { token: refresh_token, token_type_hint: 'refresh_token' })
}
