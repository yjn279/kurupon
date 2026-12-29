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

const config: ExpoConfig = {
  name: 'くるぽか',
  slug: 'kurupoka',
  version: '1.0.0',
  scheme: 'kurupoka',
  platforms: ['ios', 'web'],
  orientation: 'portrait',
  ios: {
    bundleIdentifier: 'app.kurupoka',
    supportsTablet: false,
    usesAppleSignIn: true,
    config: { usesNonExemptEncryption: false },
  },
  plugins: ['expo-router', 'expo-apple-authentication', 'expo-iap'],
}

export default config
