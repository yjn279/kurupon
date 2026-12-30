import { Tabs } from 'expo-router/js-tabs'
import { Image, useWindowDimensions, type ColorValue, type ImageSourcePropType } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, size, space } from '@/ui/theme'
import { useWorkshop } from '@/ui/workshop'

const icon =
  (source: ImageSourcePropType) =>
  ({ color: tint }: { color: ColorValue }) => <Image source={source} style={{ width: 24, height: 24, tintColor: tint }} />

/** 下の移動の文字の大きさ */
const LABEL = 12

export default function TabsLayout() {
  const { bottom } = useSafeAreaInsets()
  const { fontScale } = useWindowDimensions()
  const news = useWorkshop().jobs.some(({ state }) => state === 'made' || state === 'failed')
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: color.ground },
        tabBarActiveTintColor: color.press,
        tabBarInactiveTintColor: color.quiet,
        tabBarStyle: {
          // 文字を大きくする設定では、増えた1行ぶんだけ高くする
          height: size.tabBar + bottom + LABEL * 1.5 * (fontScale - 1),
          paddingTop: space.small,
          backgroundColor: color.ground,
          borderTopColor: color.line,
        },
        tabBarLabelStyle: { fontSize: LABEL, fontWeight: '700' },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'まわす', tabBarIcon: icon(require('@/ui/images/roll.png')) }} />
      <Tabs.Screen name="shelf" options={{ title: 'たな', tabBarIcon: icon(require('@/ui/images/shelf.png')) }} />
      <Tabs.Screen name="trade" options={{ title: 'こうかん', tabBarIcon: icon(require('@/ui/images/trade.png')) }} />
      <Tabs.Screen
        name="create"
        options={{
          title: 'つくる',
          tabBarIcon: icon(require('@/ui/images/create.png')),
          // 頼んだ品の結果が出たことを、ほかの画面にいる人に点で知らせる
          tabBarBadge: news ? '' : undefined,
          tabBarBadgeStyle: { backgroundColor: color.press, minWidth: 10, height: 10, borderRadius: 5 },
          tabBarAccessibilityLabel: news ? 'つくる、頼んだ品の結果が出ています' : undefined,
        }}
      />
    </Tabs>
  )
}
