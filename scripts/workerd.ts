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
  config.vars = { ...config.vars, ANONYMOUS_LIMIT: limit, ...vars }
  const server = createTestHarness({ root, workers: [{ config }] })
  const { url } = await server.listen()
  /** 起動し直すと取り直しになる */
  const open = () => server.getWorker().getDurableObjectStorage('MAIN', { name: 'main' })
  let storage = await open()

  return {
    url,
    /** Durable Object の中で SQL を実行し、行を返す */
    sql: <Row = Record<string, unknown>>(query: string, ...values: (string | number | null)[]) =>
      storage.exec(query, ...values) as Promise<Row[]>,
    /** サーバーが console.log に書いた行 */
    logs: () => server.getLogs().map(({ message }) => message),
    /** 保存した中身を残して、起動し直す。タイマーが残る Object は追い出せないので、実行環境ごと読み直す */
    restart: async () => {
      await server.update((options) => options)
      storage = await open()
    },
    close: () => server.close(),
  }
}
