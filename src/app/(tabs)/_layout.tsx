import { Tabs } from 'expo-router/js-tabs'
import { Image, type ColorValue, type ImageSourcePropType } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, size, space } from '@/ui/theme'

const icon =
  (source: ImageSourcePropType) =>
  ({ color: tint }: { color: ColorValue }) => <Image source={source} style={{ width: 24, height: 24, tintColor: tint }} />

export default function TabsLayout() {
  const { bottom } = useSafeAreaInsets()
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: color.ground },
        tabBarActiveTintColor: color.press,
        tabBarInactiveTintColor: color.quiet,
        tabBarStyle: {
          height: size.tabBar + bottom,
          paddingTop: space.small,
          backgroundColor: color.ground,
          borderTopColor: color.line,
        },
        tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'まわす', tabBarIcon: icon(require('@/ui/images/roll.png')) }} />
    </Tabs>
  )
}
