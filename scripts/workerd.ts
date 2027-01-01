// 手元の workerd でサーバーを起動する。Docker も Cloudflare のサインインも要らない
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestHarness } from 'wrangler'

const root = join(import.meta.dirname, '../server')

/**
 * 空の状態で起動する。番地は起動ごとに空いている所になる。
 * limit は、同じ回線が60秒で匿名を始められる回数。手元では同じ接続元から何度も始めるので、既定は大きくする。
 * vars は wrangler.json の設定と秘密の値の差し替えで、Apple の接続先は代役（startStore の vars）にする
 */
export async function startServer({ vars, limit = 1_000_000 }: { vars: Record<string, string>; limit?: number }) {
  const config = JSON.parse(readFileSync(join(root, 'wrangler.json'), 'utf8'))
  config.ratelimits[0].simple.limit = limit
  config.vars = { ...config.vars, ...vars }
  const server = createTestHarness({ root, workers: [{ config }] })
  const { url } = await server.listen()
  const worker = server.getWorker()
  const storage = await worker.getDurableObjectStorage('MAIN', { name: 'main' })

  return {
    url,
    /** Durable Object の中で SQL を実行し、行を返す */
    sql: <Row = Record<string, unknown>>(query: string, ...values: (string | number | null)[]) =>
      storage.exec(query, ...values) as Promise<Row[]>,
    /** サーバーが console.log に書いた行 */
    logs: () => server.getLogs().map(({ message }) => message),
    /** 保存した中身を残して、Durable Object を起動し直す */
    restart: () => worker.evictDurableObject('MAIN', { name: 'main' }),
    close: () => server.close(),
  }
}
