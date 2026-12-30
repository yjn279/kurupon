import { router } from 'expo-router'
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Screen } from '@/ui/Controls'
import { pages } from '@/ui/legal'
import { color, size, space } from '@/ui/theme'

function Row({ label, open }: { label: string; open: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={open}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Text style={styles.label}>{label}</Text>
      <View style={styles.arrow} />
    </Pressable>
  )
}

export default function About() {
  const { bottom } = useSafeAreaInsets()
  return (
    <Screen reading title="このアプリについて">
      <ScrollView contentContainerStyle={{ paddingHorizontal: space.side, paddingBottom: bottom + space.large }}>
        <View style={styles.brand}>
          <Image source={require('../../assets/splash.png')} style={styles.toy} />
          <Text style={styles.title}>くるポン</Text>
        </View>
        {pages.map(({ id, title }) => (
          <Row key={id} label={title} open={() => router.push({ pathname: '/legal/[page]', params: { page: id } })} />
        ))}
        <Row label="退会" open={() => router.push('/withdraw')} />
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  brand: { alignItems: 'center', paddingVertical: space.large, gap: space.small },
  toy: { width: 108, height: 108 },
  title: { color: color.ink, fontSize: size.title, fontWeight: '900', letterSpacing: -2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.small,
    paddingVertical: space.medium,
    minHeight: size.button,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  label: { flex: 1, color: color.ink, fontSize: size.body, fontWeight: '700' },
  arrow: {
    width: 10,
    height: 10,
    marginRight: space.small,
    borderRightWidth: 2,
    borderTopWidth: 2,
    borderColor: color.press,
    transform: [{ rotate: '45deg' }],
  },
})
