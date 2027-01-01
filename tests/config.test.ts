import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const settings = [
  'EXPO_PUBLIC_SERVER_URL',
  'EXPO_PUBLIC_OPERATOR_NAME',
  'EXPO_PUBLIC_OPERATOR_ADDRESS',
  'EXPO_PUBLIC_OPERATOR_PHONE',
  'EXPO_PUBLIC_OPERATOR_EMAIL',
  'EXPO_PUBLIC_TERMS_START',
]
const server = { EXPO_PUBLIC_SERVER_URL: 'https://example.com' }
const filled = {
  ...Object.fromEntries(settings.map((key) => [key, 'test'])),
  ...server,
  EXPO_PUBLIC_TERMS_START: '2027-01-31',
}

function expoConfig(overrides: Record<string, string>) {
  // 手元の .env と環境変数に結果が左右されないようにする
  const env: NodeJS.ProcessEnv = { ...process.env, EXPO_NO_DOTENV: '1' }
  for (const key of ['APP_ENV', 'APP_STANDIN', 'APP_VERSION', 'APP_BUILD_NUMBER', ...settings]) delete env[key]
  return spawnSync('node_modules/.bin/expo', ['config', '--json'], {
    env: Object.assign(env, overrides),
    encoding: 'utf8',
  })
}

const productionEnv = { APP_ENV: 'production', APP_VERSION: '0.0.0' }
const developmentEnv = { APP_VERSION: '0.0.0', ...server }

test('本番は、足りない設定の名前だけを全部示して失敗する', () => {
  const result = expoConfig(productionEnv)
  assert.notEqual(result.status, 0)
  for (const key of settings) assert.match(result.stderr, new RegExp(key))

  const one = expoConfig({ ...productionEnv, ...filled, EXPO_PUBLIC_OPERATOR_PHONE: '' })
  assert.notEqual(one.status, 0)
  assert.match(one.stderr, /EXPO_PUBLIC_OPERATOR_PHONE/)
  assert.doesNotMatch(one.stderr, /EXPO_PUBLIC_OPERATOR_NAME/)
})

test('本番は、設定がそろえば成功する', () => {
  const result = expoConfig({ ...productionEnv, ...filled })
  assert.equal(result.status, 0, result.stderr)
})

test('接続先が無いか形が違えば失敗する', () => {
  for (const value of ['', 'example.com', 'https://example.com/', 'https://example.com/api', ' https://example.com']) {
    const result = expoConfig({ ...developmentEnv, EXPO_PUBLIC_SERVER_URL: value })
    assert.notEqual(result.status, 0, value)
    assert.match(result.stderr, /EXPO_PUBLIC_SERVER_URL/)
  }
})

test('本番は、接続先が https でなければ失敗する', () => {
  const result = expoConfig({ ...productionEnv, ...filled, EXPO_PUBLIC_SERVER_URL: 'http://127.0.0.1:8788' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /https にします/)
})

test('本番には、代役を入れられない', () => {
  const result = expoConfig({ ...productionEnv, ...filled, APP_STANDIN: '1' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /APP_STANDIN/)
})
