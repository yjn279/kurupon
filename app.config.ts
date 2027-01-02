import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExpoConfig } from 'expo/config'

const requiredInProduction = [
  'EXPO_PUBLIC_SERVER_URL',
  'EXPO_PUBLIC_OPERATOR_NAME',
  'EXPO_PUBLIC_OPERATOR_ADDRESS',
  'EXPO_PUBLIC_OPERATOR_PHONE',
  'EXPO_PUBLIC_OPERATOR_EMAIL',
  'EXPO_PUBLIC_TERMS_START',
]

if (!process.env.APP_VERSION) throw new Error('APP_VERSION で版を指定します')

if (process.env.APP_ENV === 'production') {
  const missing = requiredInProduction.filter((key) => !process.env[key]?.trim())
  if (missing.length > 0) throw new Error(`本番の設定が足りません: ${missing.join(', ')}`)

  // 無い日付（2月30日など）は、日付として読み直すと同じ文字にならない
  const start = process.env.EXPO_PUBLIC_TERMS_START!
  const date = new Date(start)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || Number.isNaN(date.getTime()) || !date.toISOString().startsWith(start))
    throw new Error('EXPO_PUBLIC_TERMS_START は、2027-01-31 の形の日付にします')
  if (process.env.APP_STANDIN) throw new Error('本番に代役は入れられません。APP_STANDIN を外します')
}

// 接続先が無いか形の違うアプリは、起動しても動かないので、作る時に止める。本番は https だけ
const server = process.env.EXPO_PUBLIC_SERVER_URL ?? ''
if (!URL.canParse(server) || new URL(server).origin !== server)
  throw new Error('EXPO_PUBLIC_SERVER_URL は、https://example.com の形（末尾の / なし）にします')
if (process.env.APP_ENV === 'production' && !server.startsWith('https://'))
  throw new Error('本番の EXPO_PUBLIC_SERVER_URL は、https にします')

/** 絵を描く仕組みの指紋。端末に残した絵は、これが変わると使わない */
function drawing() {
  const files = ['package-lock.json']
  for (const folder of ['src/recipe', 'server/recipe'])
    files.push(...readdirSync(join(import.meta.dirname, folder)).map((file) => join(folder, file)))
  const hash = createHash('sha256')
  for (const file of files.sort()) hash.update(readFileSync(join(import.meta.dirname, file)))
  return hash.digest('hex').slice(0, 16)
}

const config: ExpoConfig = {
  name: 'くるポン',
  slug: 'kurupon',
  version: process.env.APP_VERSION,
  scheme: 'kurupon',
  platforms: ['ios', 'web'],
  orientation: 'portrait',
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: 'com.yjn279.kurupon',
    appleTeamId: '54NL57R2BY',
    buildNumber: process.env.APP_BUILD_NUMBER,
    supportsTablet: false,
    usesAppleSignIn: true,
    config: { usesNonExemptEncryption: false },
  },
  extra: { drawing: drawing() },
  plugins: [
    'expo-router',
    'expo-apple-authentication',
    'expo-iap',
    // 写真は iOS の選ぶ画面で1枚だけ受け取る。カメラとマイクは使わない
    [
      'expo-image-picker',
      {
        photosPermission: '品を作る手がかりにする写真を選ぶために使います。',
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 160, backgroundColor: '#f1f2f6' }],
  ],
}

export default config
