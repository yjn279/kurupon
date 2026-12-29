import { revokeAppleSignIn } from '../_shared/apple-id.ts'
import { cors } from '../_shared/cors.ts'
import { db } from '../_shared/server.ts'

const reply = (status: number, body: object) => Response.json(body, { status, headers: cors })

// Apple の許可を取り消してから、データと利用者を消す。途中で失敗したら、そこで止めてエラーを返す
Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors })
  try {
    const token = request.headers.get('Authorization')?.replace('Bearer ', '')
    const { data, error: invalidToken } = await db.auth.getUser(token ?? '')
    if (invalidToken) {
      console.error(invalidToken)
      return reply(401, { error: 'sign_in_required' })
    }
    const { id, is_anonymous } = data.user

    if (!is_anonymous) {
      const { authorizationCode } = await request.json()
      if (typeof authorizationCode !== 'string' || !authorizationCode) {
        return reply(400, { error: 'authorization_required' })
      }
      // Apple の利用者番号は、ログイン情報の identities にある
      const subjects = (data.user.identities ?? []).map((identity) => identity.id)
      await revokeAppleSignIn(authorizationCode, subjects)
    }

    const deleted = await db.rpc('delete_account_data', { user_id: id })
    if (deleted.error) throw deleted.error
    return reply(200, {})
  } catch (error) {
    console.error(error)
    return reply(500, { error: 'unexpected' })
  }
})
