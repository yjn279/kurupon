import { NativeTabs } from 'expo-router/native-tabs'
import { Platform, View, type ImageSourcePropType } from 'react-native'
import { color } from '@/ui/theme'
import { useWorkshop } from '@/ui/workshop'

export default function TabsLayout() {
  const news = useWorkshop().jobs.some(({ state }) => state === 'made' || state === 'failed')
  /** 余白は、各画面が自分で空ける */
  const tab = (name: string, label: string, icon: ImageSourcePropType, dot = false) => (
    <NativeTabs.Trigger name={name} disableAutomaticContentInsets contentStyle={{ backgroundColor: color.ground }}>
      <NativeTabs.Trigger.Icon src={icon} renderingMode="template" />
      <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
      {/* 頼んだ品の結果が出たことを、ほかの画面にいる人に点で知らせる */}
      {dot && <NativeTabs.Trigger.Badge> </NativeTabs.Trigger.Badge>}
    </NativeTabs.Trigger>
  )
  const tabs = (
    <NativeTabs tintColor={color.press} badgeBackgroundColor={color.press}>
      {tab('index', 'まわす', require('@/ui/images/roll.png'))}
      {tab('shelf', 'たな', require('@/ui/images/shelf.png'))}
      {tab('trade', 'こうかん', require('@/ui/images/trade.png'))}
      {tab('create', 'つくる', require('@/ui/images/create.png'), news)}
    </NativeTabs>
  )
  // Web の代わりの表示は、移動を画面の上に重ねるので、その分を空ける
  return Platform.OS === 'web' ? <View style={{ flex: 1, paddingTop: 64 }}>{tabs}</View> : tabs
}
