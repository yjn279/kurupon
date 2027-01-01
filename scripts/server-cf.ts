// 手元のサーバーと Apple の代役を起動する。サーバーは固定の番地（PORT で変える）で、起動のたびに空の状態から始まる
import { createServer, request } from 'node:http'
import { startStore } from './store.ts'
import { startServer } from './workerd.ts'

const port = Number(process.env.PORT ?? 8788)
const store = await startStore()
console.log(`代役: ${store.url}`)
const server = await startServer({ vars: store.vars })

// workerd の番地は選べないので、固定の番地からそのまま取り次ぐ
const front = createServer((incoming, outgoing) => {
  const options = { method: incoming.method, headers: incoming.headers }
  incoming.pipe(
    request(new URL(incoming.url!, server.url), options, (reply) => {
      outgoing.writeHead(reply.statusCode!, reply.headers)
      reply.pipe(outgoing)
    }),
  )
}).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}`))
