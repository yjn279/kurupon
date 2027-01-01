import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

type SourceMap = { sections: { map: { sources: string[] } }[] }

/** iPhone 向けに書き出して、まとめの元ファイルの一覧を返す */
function sources(t: TestContext, variant: 'demo' | 'live', more: Record<string, string> = {}) {
  const out = mkdtempSync(join(tmpdir(), `kurupon-${variant}-`))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  // 手元の .env と環境変数に結果が左右されないようにする。本番用に要る接続先は、仮の値を渡す
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('EXPO_PUBLIC_') || key === 'APP_ENV' || key === 'APP_STANDIN') delete env[key]
  Object.assign(env, { EXPO_NO_DOTENV: '1', APP_VARIANT: variant, APP_VERSION: '0.0.0' })
  if (variant === 'live') env.EXPO_PUBLIC_SERVER_URL = 'https://example.com'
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

test('見本版のまとめは、端末の中の代役を使い、サーバーを呼ぶ処理が入らない', (t) => {
  const files = sources(t, 'demo')
  for (const name of ['api.ts', 'platform.ts', 'operator.ts', 'demo-seed.json'])
    assert.ok(includes(files, `/src/lib/demo/${name}`), `${name} がありません`)
  for (const part of server) assert.ok(!includes(files, part), `${part} が入っています`)
})

test('本番用のまとめに、見本版と代役と Supabase の部品が入らない', (t) => {
  const files = sources(t, 'live')
  for (const part of server) assert.ok(includes(files, part), `${part} がありません`)
  for (const part of ['/src/lib/demo/', '/@supabase/', ...standin])
    assert.ok(!includes(files, part), `${part} が入っています`)
})

test('APP_STANDIN=1 のまとめは、端末の機能だけを代役にする', (t) => {
  const files = sources(t, 'live', { APP_STANDIN: '1' })
  for (const part of ['/src/lib/api.ts', ...standin]) assert.ok(includes(files, part), `${part} がありません`)
  assert.ok(!includes(files, '/src/lib/platform.ts'), '本物の端末の処理が入っています')
})
