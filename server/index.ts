// 入口。回数の制限だけを行い、残りは Durable Object に渡す
import { ApiError } from './errors.ts'

export { Main } from './object.ts'

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/auth/anonymous') {
      // 回線ごとの制限。IP は保存しない
      const ip = request.headers.get('CF-Connecting-IP')
      if (!ip) throw new Error('CF-Connecting-IP がありません')
      const { success } = await env.LIMIT.limit({ key: ip })
      if (!success) return new ApiError('rate_limited', 429).response()
    }
    // 置き場所の指定は、この Object を最初に取り出した時だけ効く
    return env.MAIN.get(env.MAIN.idFromName('main'), { locationHint: 'apac-ne' }).fetch(request)
  },
} satisfies ExportedHandler<Env>
