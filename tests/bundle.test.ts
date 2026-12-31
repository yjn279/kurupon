import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

type SourceMap = { sources: string[] } | { sections: { map: { sources: string[] } }[] }

/** iPhone 向けに書き出して、まとめの元ファイルの一覧を返す */
function sources(t: TestContext, variant: 'demo' | 'live') {
  const out = mkdtempSync(join(tmpdir(), `kurupon-${variant}-`))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  // 手元の .env と環境変数に結果が左右されないようにする。サーバーの接続先は渡さない
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) if (key.startsWith('EXPO_PUBLIC_') || key === 'APP_ENV') delete env[key]
  Object.assign(env, { EXPO_NO_DOTENV: '1', APP_VARIANT: variant, APP_VERSION: '0.0.0' })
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
    // 地図は、1つにまとまった形と、区切りに分かれた形がある
    return 'sections' in map ? map.sections.flatMap((section) => section.map.sources) : map.sources
  })
}

const includes = (files: string[], part: string) => files.some((file) => file.includes(part))
const server = ['/src/lib/api.ts', '/src/lib/platform.ts', '/src/lib/operator.ts', '/@supabase/supabase-js/']

test('見本版のまとめは、端末の中の代役を使い、サーバーを呼ぶ処理が入らない', (t) => {
  const files = sources(t, 'demo')
  for (const name of ['api.ts', 'platform.ts', 'operator.ts', 'demo-seed.json'])
    assert.ok(includes(files, `/src/lib/demo/${name}`), `${name} がありません`)
  for (const part of server) assert.ok(!includes(files, part), `${part} が入っています`)
})

test('本番用のまとめに、見本版が入らない', (t) => {
  const files = sources(t, 'live')
  for (const part of server) assert.ok(includes(files, part), `${part} がありません`)
  assert.ok(!includes(files, '/src/lib/demo/'), 'src/lib/demo/ が入っています')
})
