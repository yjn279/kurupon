import { DurableObject } from 'cloudflare:workers'
import { deleteUser, issueNonce, signIn } from './account.ts'
import { appleKeys, revokeAppleSignIn, verifyIdentity } from './apple-id.ts'
import { invalid, object } from './args.ts'
import { newToken, sessionUser, startAnonymous, tokenHash, type User } from './auth.ts'
import { migrate } from './db.ts'
import { ApiError } from './errors.ts'
import { rpc } from './rpc/index.ts'

/** データと処理の全部を持つ、1個だけの Durable Object */
export class Main extends DurableObject<Env> {
  private keys?: ReturnType<typeof appleKeys>

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    migrate(ctx.storage)
  }

  async fetch(request: Request): Promise<Response> {
    try {
      return Response.json(await this.route(request))
    } catch (error) {
      if (error instanceof ApiError) return error.response()
      throw error
    }
  }

  private async route(request: Request): Promise<unknown> {
    const { pathname } = new URL(request.url)
    if (request.method === 'POST') {
      if (pathname === '/auth/anonymous') return startAnonymous(this.ctx.storage)
      if (pathname === '/auth/nonce') return this.nonce(request)
      if (pathname === '/auth/apple') return this.signInWithApple(request)
      if (pathname === '/account/delete') return this.deleteAccount(request)
      if (pathname.startsWith('/rpc/')) return this.call(request, pathname.slice('/rpc/'.length))
    }
    throw new ApiError('not_found', 404)
  }

  /** トークンの持ち主を読み、同じ取引の中で run を実行する。外を待った後は、これで状態を読み直して書く */
  private asUser<Result>(hashed: string, run: (user: User, sql: SqlStorage, now: string) => Result): Result {
    const { sql } = this.ctx.storage
    return this.ctx.storage.transactionSync(() => run(sessionUser(sql, hashed), sql, new Date().toISOString()))
  }

  private async nonce(request: Request) {
    return this.asUser(await tokenHash(request), (user, sql, now) => issueNonce(sql, user, now))
  }

  private async signInWithApple(request: Request) {
    const hashed = await tokenHash(request)
    // 知らないトークンの依頼では、Apple と通信しない
    this.asUser(hashed, () => {})
    const { identityToken } = object(parse(await request.text()))
    if (typeof identityToken !== 'string') throw invalid()
    this.keys ??= appleKeys(this.env)
    const identity = await verifyIdentity(this.env, this.keys, identityToken)
    const added = await newToken()
    const { switched, leftBehind } = this.asUser(hashed, (user, sql, now) =>
      signIn(sql, user, identity, added.hashed, now),
    )
    // 引き継いだ時は、口座の新しいトークンを返す。ほかは今のトークンのまま
    return { token: switched ? added.token : request.headers.get('Authorization')!.slice('Bearer '.length), leftBehind }
  }

  private async deleteAccount(request: Request) {
    const hashed = await tokenHash(request)
    const { authorizationCode } = object(parse(await request.text()))
    // 匿名はそのまま消す。匿名かどうかの確かめと削除は、同じ取引にする
    const subject = this.asUser(hashed, (user, sql) => {
      if (user.anonymous) return void deleteUser(sql, user.id)
      if (typeof authorizationCode !== 'string' || !authorizationCode) throw new ApiError('authorization_required')
      return sql.exec<{ apple_sub: string }>('SELECT apple_sub FROM users WHERE id = ?', user.id).one().apple_sub
    })
    // Apple の許可を取り消してから消す。取り消しに失敗したら、何も消さない
    if (subject !== undefined) {
      await revokeAppleSignIn(this.env, authorizationCode as string, subject)
      this.asUser(hashed, (user, sql) => deleteUser(sql, user.id))
    }
    return {}
  }

  private async call(request: Request, name: string) {
    const hashed = await tokenHash(request)
    const args = parse(await request.text())
    // 読んだ行と書いた行を記録するために、この依頼の問い合わせを集める
    const cursors: { rowsRead: number; rowsWritten: number }[] = []
    const sql = {
      exec: (query: string, ...values: unknown[]) => {
        const cursor = this.ctx.storage.sql.exec(query, ...values)
        cursors.push(cursor)
        return cursor
      },
    } as SqlStorage
    // トークンの確かめと関数を、同じ取引にする
    const result = this.ctx.storage.transactionSync(() => {
      const user = sessionUser(sql, hashed)
      if (!Object.hasOwn(rpc, name)) throw new ApiError('not_found', 404)
      // 返す物が無い関数は null
      return rpc[name]({ sql, user, now: new Date().toISOString() }, object(args)) ?? null
    })
    const total = (key: 'rowsRead' | 'rowsWritten') => cursors.reduce((sum, cursor) => sum + cursor[key], 0)
    console.log(JSON.stringify({ rpc: name, rowsRead: total('rowsRead'), rowsWritten: total('rowsWritten') }))
    return result
  }
}

/** 依頼の本文。空なら引数なし */
function parse(body: string): unknown {
  try {
    return body ? JSON.parse(body) : {}
  } catch {
    throw invalid()
  }
}
