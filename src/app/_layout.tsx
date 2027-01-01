import { Stack } from 'expo-router'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { SessionProvider } from '@/ui/session'
import { color } from '@/ui/theme'

export default function Layout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        {/* 横になぞるのは品を回す操作なので、戻るスワイプは画面の端だけで受ける */}
        <Stack
          screenOptions={{
            headerShown: false,
            fullScreenGestureEnabled: false,
            contentStyle: { backgroundColor: color.ground },
          }}
        />
      </SessionProvider>
    </SafeAreaProvider>
  )
}
