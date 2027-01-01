import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
  for (const key of ['APP_ENV', 'APP_STANDIN', 'APP_VARIANT', 'APP_VERSION', 'APP_BUILD_NUMBER', ...settings]) delete env[key]
  return spawnSync('node_modules/.bin/expo', ['config', '--json'], {
    env: Object.assign(env, overrides),
    encoding: 'utf8',
  })
}

// 版は eas.json ではなく、EAS の production の環境が持つ
const productionEnv: Record<string, string> = {
  ...JSON.parse(readFileSync('eas.json', 'utf8')).build.production.env,
  APP_VERSION: '0.0.0',
}
const developmentEnv = { APP_VARIANT: 'live', APP_VERSION: '0.0.0', ...server }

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

test('本番は、規約の始まる日が日付の形でなければ失敗する', () => {
  for (const value of ['2027年1月31日', '2027-1-31', '2027-02-30', '2027-13-01', ' 2027-01-31']) {
    const result = expoConfig({ ...productionEnv, ...filled, EXPO_PUBLIC_TERMS_START: value })
    assert.notEqual(result.status, 0, value)
    assert.match(result.stderr, /EXPO_PUBLIC_TERMS_START/)
  }
})

test('本番は、設定がそろえば成功する', () => {
  const result = expoConfig({ ...productionEnv, ...filled })
  assert.equal(result.status, 0, result.stderr)
})

test('開発中は、見本版も本番用も、本番の設定が無くても成功する。接続先が要るのは本番用だけ', () => {
  for (const env of [{ APP_VARIANT: 'demo', APP_VERSION: '0.0.0' }, developmentEnv]) {
    const result = expoConfig(env)
    assert.equal(result.status, 0, result.stderr)
  }
})

test('本番用は、接続先が無いか形が違えば失敗する', () => {
  for (const value of ['', 'example.com', 'https://example.com/', 'https://example.com/api', ' https://example.com']) {
    const result = expoConfig({ ...developmentEnv, EXPO_PUBLIC_SERVER_URL: value })
    assert.notEqual(result.status, 0, value)
    assert.match(result.stderr, /EXPO_PUBLIC_SERVER_URL/)
  }
})

test('本番には、代役を入れられない', () => {
  const result = expoConfig({ ...productionEnv, ...filled, APP_STANDIN: '1' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /APP_STANDIN/)
})

test('APP_VARIANT が無いか、demo でも live でもなければ失敗する', () => {
  for (const env of [{ APP_VERSION: '0.0.0' }, { ...developmentEnv, APP_VARIANT: 'x' }]) {
    const result = expoConfig(env)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /APP_VARIANT/)
  }
})

test('APP_VERSION が無ければ失敗する', () => {
  const result = expoConfig({ APP_VARIANT: 'live', ...server })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /APP_VERSION/)
})

test('版とビルド番号は、渡した値になる', () => {
  const result = expoConfig({ ...developmentEnv, APP_VERSION: '0.2.0', APP_BUILD_NUMBER: '7' })
  assert.equal(result.status, 0, result.stderr)
  const { version, ios } = JSON.parse(result.stdout)
  assert.deepEqual([version, ios.buildNumber], ['0.2.0', '7'])
})
