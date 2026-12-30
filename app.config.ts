import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExpoConfig } from 'expo/config'

const requiredInProduction = [
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_KEY',
  'EXPO_PUBLIC_OPERATOR_NAME',
  'EXPO_PUBLIC_OPERATOR_ADDRESS',
  'EXPO_PUBLIC_OPERATOR_PHONE',
  'EXPO_PUBLIC_OPERATOR_EMAIL',
]

if (process.env.APP_ENV === 'production') {
  const missing = requiredInProduction.filter((key) => !process.env[key]?.trim())
  if (missing.length > 0) throw new Error(`本番の設定が足りません: ${missing.join(', ')}`)
}

/** 絵を描く仕組みの指紋。端末に残した絵は、これが変わると使わない */
function drawing() {
  const files = ['package-lock.json']
  for (const folder of ['src/recipe', 'supabase/functions/_shared/recipe'])
    files.push(...readdirSync(join(import.meta.dirname, folder)).map((file) => join(folder, file)))
  const hash = createHash('sha256')
  for (const file of files.sort()) hash.update(readFileSync(join(import.meta.dirname, file)))
  return hash.digest('hex').slice(0, 16)
}

const config: ExpoConfig = {
  name: 'くるポン',
  slug: 'kurupon',
  version: '1.0.0',
  scheme: 'kurupon',
  platforms: ['ios', 'web'],
  orientation: 'portrait',
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: 'app.kurupon',
    supportsTablet: false,
    usesAppleSignIn: true,
    config: { usesNonExemptEncryption: false },
  },
  extra: { drawing: drawing() },
  plugins: [
    'expo-router',
    'expo-apple-authentication',
    'expo-iap',
    ['expo-splash-screen', { image: './assets/splash.png', imageWidth: 160, backgroundColor: '#ffffff' }],
  ],
}

export default config
