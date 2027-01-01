import { DurableObject } from 'cloudflare:workers'
import { invalid, object } from './args.ts'
import { sessionUser, startAnonymous, tokenHash } from './auth.ts'
import { migrate } from './db.ts'
import { ApiError } from './errors.ts'
import { rpc } from './rpc/index.ts'

/** データと処理の全部を持つ、1個だけの Durable Object */
export class Main extends DurableObject<Env> {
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
      if (pathname.startsWith('/rpc/')) return this.call(request, pathname.slice('/rpc/'.length))
    }
    throw new ApiError('not_found', 404)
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
