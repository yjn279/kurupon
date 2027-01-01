import { Stack } from 'expo-router'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { SessionProvider } from '@/ui/session'
import { color } from '@/ui/theme'

/** 番地を指して開いた画面からも、戻れるように、下にタブを置く */
export const unstable_settings = { anchor: '(tabs)' }

export default function Layout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        {/* 横になぞるのは品を回す操作なので、戻るスワイプは画面の端だけで受ける */}
        <Stack
          screenOptions={{
            headerTransparent: true,
            headerShadowVisible: false,
            headerTintColor: color.ink,
            headerTitleStyle: { fontWeight: '700' },
            headerBackTitle: 'もどる',
            headerBackButtonDisplayMode: 'minimal',
            fullScreenGestureEnabled: false,
            contentStyle: { backgroundColor: color.ground },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  )
}
