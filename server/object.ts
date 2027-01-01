import { DurableObject } from 'cloudflare:workers'
import { deleteUser, issueNonce, signIn } from './account.ts'
import { checkApp, refuse, verifySigned, verifyTransaction } from './apple.ts'
import { appleKeys, revokeAppleSignIn, verifyIdentity } from './apple-id.ts'
import { invalid, object } from './args.ts'
import { newToken, sessionUser, startAnonymous, tokenHash, type User } from './auth.ts'
import { migrate } from './db.ts'
import { ApiError } from './errors.ts'
import { countStart } from './limit.ts'
import { aiClient, answer, beginItem, beginPlan, type Begin } from './makes.ts'
import { pendingSets, requireOperator } from './ops.ts'
import { confirmPurchase, refundPurchase } from './purchases.ts'
import { rpc } from './rpc/index.ts'

/** データと処理の全部を持つ、1個だけの Durable Object */
export class Main extends DurableObject<Env> {
  private keys?: ReturnType<typeof appleKeys>
  /** 回線ごとの、直近の匿名の開始の数 */
  private readonly starts = new Map<string, number>()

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
    // 運営の鍵はヘッダーで受ける。利用者のトークンでは通らない
    if (request.method === 'GET' && pathname === '/ops/pending') {
      await requireOperator(this.env, request)
      return pendingSets(this.ctx.storage.sql)
    }
    if (request.method === 'POST') {
      if (pathname === '/auth/anonymous') return this.anonymous(request)
      if (pathname === '/auth/nonce') return this.nonce(request)
      if (pathname === '/auth/apple') return this.signInWithApple(request)
      if (pathname === '/account/delete') return this.deleteAccount(request)
      if (pathname === '/purchases/confirm') return this.confirmTransaction(request)
      if (pathname === '/apple/notifications') return this.appleNotification(request)
      if (pathname === '/make/item') return this.make(request, beginItem)
      if (pathname === '/make/plan') return this.make(request, beginPlan)
      if (pathname.startsWith('/rpc/')) return this.call(request, pathname.slice('/rpc/'.length))
    }
    throw new ApiError('not_found', 404)
  }

  /** トークンの持ち主を読み、同じ取引の中で run を実行する。外を待った後は、これで状態を読み直して書く */
  private asUser<Result>(hashed: string, run: (user: User, sql: SqlStorage, now: string) => Result): Result {
    const { sql } = this.ctx.storage
    return this.ctx.storage.transactionSync(() => run(sessionUser(sql, hashed), sql, new Date().toISOString()))
  }

  /** 数えるのは、何も await せず、表に書く前 */
  private anonymous(request: Request) {
    const ip = request.headers.get('CF-Connecting-IP')
    if (!ip) throw new Error('CF-Connecting-IP がありません')
    countStart(this.starts, ip, this.env.ANONYMOUS_LIMIT)
    return startAnonymous(this.ctx.storage)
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

  /** AI を待つ処理は取引の外で行い、端末が離れても結果を保存し終えるまで続ける */
  private async make(request: Request, begin: Begin) {
    const hashed = await tokenHash(request)
    const body = await request.text()
    // 設定が足りなければ、1回分を押さえる前に失敗する
    const client = aiClient(this.env)
    const begun = this.asUser(hashed, (user, sql, now) => begin(sql, user, now, object(parse(body))))
    if ('saved' in begun) return begun.saved
    const work = answer(client, (run) => this.asUser(hashed, (_, sql, now) => run(sql, now)), begun)
    this.ctx.waitUntil(work)
    return work
  }

  /** ログインは要らない。取引は、署名と購入の番号で購入の行に結びつく */
  private async confirmTransaction(request: Request) {
    const { transaction } = await signedBody(request)
    const verified = await verifyTransaction(this.env, transaction)
    this.ctx.storage.transactionSync(() =>
      confirmPurchase(this.ctx.storage.sql, verified, new Date().toISOString()),
    )
    return {}
  }

  /** App Store の通知。反映するのは返金と返金の取り消しで、ほかの種類は受け取るだけ */
  private async appleNotification(request: Request) {
    const { signedPayload } = await signedBody(request)
    const { notificationType, data, signedDate } = await verifySigned(this.env, signedPayload)
    if (notificationType !== 'REFUND' && notificationType !== 'REFUND_REVERSED') return {}

    const claims = (data ?? {}) as Record<string, unknown>
    checkApp(this.env, claims)
    // 通知の順番は、署名の日時で決める
    if (typeof signedDate !== 'number') throw refuse('signedDate が無い')
    const verified = await verifyTransaction(this.env, claims.signedTransactionInfo)
    const notice = {
      refunded: notificationType === 'REFUND',
      signedAt: new Date(signedDate).toISOString(),
    }
    this.ctx.storage.transactionSync(() =>
      refundPurchase(this.ctx.storage.sql, verified, notice, new Date().toISOString()),
    )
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

/** 署名つきの文字列を運ぶ本文。読めない本文は、検証できない物 */
async function signedBody(request: Request): Promise<Record<string, unknown>> {
  try {
    return Object(JSON.parse(await request.text()))
  } catch (cause) {
    throw refuse(`本文が JSON でない ${cause}`)
  }
}

/** 依頼の本文。空なら引数なし。NUL の入った文字列は受けない（SQLite の length と LIKE は NUL で止まる） */
function parse(body: string): unknown {
  try {
    return body ? JSON.parse(body, rejectNul) : {}
  } catch {
    throw invalid()
  }
}

function rejectNul(_: string, value: unknown) {
  if (typeof value === 'string' && value.includes('\0')) throw invalid()
  return value
}
