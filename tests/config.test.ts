import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const settings = [
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_KEY',
  'EXPO_PUBLIC_OPERATOR_NAME',
  'EXPO_PUBLIC_OPERATOR_ADDRESS',
  'EXPO_PUBLIC_OPERATOR_PHONE',
  'EXPO_PUBLIC_OPERATOR_EMAIL',
]
const filled = Object.fromEntries(settings.map((key) => [key, 'test']))

function expoConfig(overrides: Record<string, string>) {
  // 手元の .env と環境変数に結果が左右されないようにする
  const env: NodeJS.ProcessEnv = { ...process.env, EXPO_NO_DOTENV: '1' }
  for (const key of ['APP_ENV', ...settings]) delete env[key]
  return spawnSync('node_modules/.bin/expo', ['config', '--json'], {
    env: Object.assign(env, overrides),
    encoding: 'utf8',
  })
}

const productionEnv: Record<string, string> = JSON.parse(readFileSync('eas.json', 'utf8')).build.production.env

test('本番は、足りない設定の名前を全部示して失敗する', () => {
  const result = expoConfig(productionEnv)
  assert.notEqual(result.status, 0)
  for (const key of settings) assert.match(result.stderr, new RegExp(key))
})

test('本番は、1つだけ欠けても失敗する', () => {
  const result = expoConfig({ ...productionEnv, ...filled, EXPO_PUBLIC_OPERATOR_PHONE: '' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /EXPO_PUBLIC_OPERATOR_PHONE/)
  assert.doesNotMatch(result.stderr, /EXPO_PUBLIC_OPERATOR_NAME/)
})

test('本番は、設定がそろえば成功する', () => {
  const result = expoConfig({ ...productionEnv, ...filled })
  assert.equal(result.status, 0, result.stderr)
})

test('開発中は、設定が無くても成功する', () => {
  const result = expoConfig({})
  assert.equal(result.status, 0, result.stderr)
})
