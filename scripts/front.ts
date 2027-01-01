// 手元の起動の取り次ぎ。決めた番地で受けて workerd に渡し、Web 版と通しの確認に要る口を足す。本番には無い
import { createServer, request, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { startStore } from './store.ts'
import type { startServer } from './workerd.ts'

/** 端末の代役（src/lib/platform.web.ts）が、Apple と App Store の代わりに呼ぶ受け口 */
const STORE_PATHS = ['/identity', '/transaction']

/** ブラウザーから呼ぶのは、手元の Web 版だけ */
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/

/** port が 0 なら、空いている番地で起動する */
export async function startFront({
  server,
  store,
  port = 0,
}: {
  server: Awaited<ReturnType<typeof startServer>>
  store: Awaited<ReturnType<typeof startStore>>
  port?: number
}) {
  const fail = (outgoing: ServerResponse, status: number, error: unknown) => {
    console.error(error)
    outgoing.writeHead(status).end(String(error))
  }
  const front = createServer(async (incoming, outgoing) => {
    const { origin } = incoming.headers
    if (origin && LOCAL.test(origin)) {
      outgoing.setHeader('Access-Control-Allow-Origin', origin)
      outgoing.setHeader('Access-Control-Allow-Headers', 'authorization, content-type')
    }
    if (incoming.method === 'OPTIONS') return void outgoing.writeHead(204).end()
    // 通しの確認の準備と確かめ用の SQL。ブラウザーの依頼には応じない
    if (incoming.url === '/sql') {
      if (origin) return void outgoing.writeHead(403).end()
      try {
        const { query, values } = JSON.parse(Buffer.concat(await incoming.toArray()).toString())
        const rows = await server.sql(query, ...values)
        outgoing.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(rows))
      } catch (error) {
        fail(outgoing, 500, error)
      }
      return
    }
    const to = STORE_PATHS.includes(incoming.url!) ? store.url : server.url
    // 行き先は to に固定する。依頼の番地は、//host や http://host の形でも、path としてだけ渡す
    const options = { method: incoming.method, headers: incoming.headers, path: incoming.url }
    const passed = request(to, options, (reply) => {
      outgoing.writeHead(reply.statusCode!, reply.headers)
      reply.pipe(outgoing)
    })
    passed.on('error', (error) => fail(outgoing, 502, error))
    incoming.pipe(passed)
  })
  await new Promise<void>((done) => front.listen(port, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${(front.address() as AddressInfo).port}`,
    close: () => {
      front.closeAllConnections()
      front.close()
    },
  }
}
