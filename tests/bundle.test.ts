import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

type SourceMap = { sections: { map: { sources: string[] } }[] }

/** iPhone 向けに書き出して、まとめの元ファイルの一覧を返す */
function sources(t: TestContext, more: Record<string, string> = {}) {
  const out = mkdtempSync(join(tmpdir(), 'kurupon-bundle-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  // 手元の .env と環境変数に結果が左右されないようにする。要る接続先は、仮の値を渡す
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('EXPO_PUBLIC_') || key === 'APP_ENV' || key === 'APP_STANDIN') delete env[key]
  Object.assign(env, { EXPO_NO_DOTENV: '1', APP_VERSION: '0.0.0', EXPO_PUBLIC_SERVER_URL: 'https://example.com' })
  Object.assign(env, more)
  // Hermes の形にまとめると、地図の一覧から JSON が抜ける
  const result = spawnSync(
    'node_modules/.bin/expo',
    ['export', '--platform', 'ios', '--source-maps', '--no-bytecode', '--output-dir', out],
    { env, encoding: 'utf8' },
  )
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const maps = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.map'))
  return maps.flatMap((file) => {
    const map: SourceMap = JSON.parse(readFileSync(join(out, file), 'utf8'))
    return map.sections.flatMap((section) => section.map.sources)
  })
}

const includes = (files: string[], part: string) => files.some((file) => file.includes(part))
const server = ['/src/lib/api.ts', '/src/lib/platform.ts', '/src/lib/operator.ts']
const standin = ['/src/lib/platform.web.ts', '/src/lib/platform.standin.ts']

test('本番用のまとめに、代役が入らない', (t) => {
  const files = sources(t)
  for (const part of server) assert.ok(includes(files, part), `${part} がありません`)
  for (const part of standin) assert.ok(!includes(files, part), `${part} が入っています`)
})

test('APP_STANDIN=1 のまとめは、端末の機能だけを代役にする', (t) => {
  const files = sources(t, { APP_STANDIN: '1' })
  for (const part of ['/src/lib/api.ts', ...standin]) assert.ok(includes(files, part), `${part} がありません`)
  assert.ok(!includes(files, '/src/lib/platform.ts'), '本物の端末の処理が入っています')
})
