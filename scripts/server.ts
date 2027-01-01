// 手元のサーバーと Apple、Claude API の代役を起動する。番地は固定（PORT で変える）で、起動のたびに空の状態から始まる
import { startFront } from './front.ts'
import { startStore } from './store.ts'
import { startServer } from './workerd.ts'

const store = await startStore()
const server = await startServer({ vars: store.vars })
const { url } = await startFront({ server, store, port: Number(process.env.PORT ?? 8788) })
console.log(url)
