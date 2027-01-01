// 手元のサーバーを、固定の番地（PORT で変える）に起動する。起動のたびに空の状態から始まる
import { createServer, request } from 'node:http'
import { startServer } from './workerd.ts'

const port = Number(process.env.PORT ?? 8788)
const server = await startServer()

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

// 閉じずに終わると workerd が残る
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    front.close()
    await server.close()
    process.exit()
  })
