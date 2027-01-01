// 入口。全部の依頼を Durable Object に渡す
export { Main } from './object.ts'

export default {
  async fetch(request, env) {
    // 置き場所の指定は、この Object を最初に取り出した時だけ効く
    return env.MAIN.get(env.MAIN.idFromName('main'), { locationHint: 'apac-ne' }).fetch(request)
  },
} satisfies ExportedHandler<Env>
