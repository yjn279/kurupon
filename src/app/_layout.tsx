import { Stack } from 'expo-router'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { SessionProvider } from '@/ui/session'
import { color } from '@/ui/theme'

export default function Layout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.ground } }} />
      </SessionProvider>
    </SafeAreaProvider>
  )
}
