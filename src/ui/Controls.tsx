import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, size, space } from './theme'

export function Button({
  label,
  onPress,
  primary,
  disabled,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.main,
        primary && disabled && { backgroundColor: color.line },
        (pressed || (disabled && !primary)) && { opacity: 0.76 },
      ]}
    >
      <Text style={[styles.label, primary && { color: disabled ? color.ink : color.onPress }]}>{label}</Text>
    </Pressable>
  )
}

export function Sheet({
  title,
  children,
  close,
  busy,
}: {
  title: string
  children: ReactNode
  close: () => void
  busy?: boolean
}) {
  const { bottom, top } = useSafeAreaInsets()
  return (
    <Modal transparent visible onRequestClose={busy ? undefined : close}>
      <View style={[styles.shade, { paddingTop: top + space.large }]}>
        <View style={[styles.sheet, { paddingBottom: bottom + space.medium }]}>
          <ScrollView contentContainerStyle={{ gap: space.medium }}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            {children}
            <Button label="閉じる" onPress={close} disabled={busy} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'))

export function Screen({
  title,
  tools,
  onBack = leave,
  children,
}: {
  title: string
  tools?: ReactNode
  onBack?: () => void
  children: ReactNode
}) {
  const { bottom, top } = useSafeAreaInsets()
  return (
    <View style={{ flex: 1, paddingTop: Math.max(space.side, top), paddingBottom: Math.max(space.medium, bottom) }}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="もどる" style={styles.back} onPress={onBack}>
          <View style={styles.chevron} />
        </Pressable>
        <Text style={styles.name} accessibilityRole="header">
          {title}
        </Text>
        {tools}
      </View>
      {children}
    </View>
  )
}

export const words = StyleSheet.create({
  body: { textAlign: 'center', color: color.ink, fontWeight: '700', fontSize: size.body },
  note: { textAlign: 'center', color: color.quiet, fontWeight: '600', fontSize: size.machine },
})
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingRight: space.side },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  chevron: {
    width: 13,
    height: 13,
    borderLeftWidth: 2.5,
    borderBottomWidth: 2.5,
    borderColor: color.ink,
    transform: [{ rotate: '45deg' }],
  },
  name: { flex: 1, fontWeight: '800', color: color.ink, fontSize: size.screen },
  shade: { flex: 1, backgroundColor: color.shade, justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: color.ground,
    padding: space.side,
    paddingTop: space.large,
    borderTopLeftRadius: space.large,
    borderTopRightRadius: space.large,
    maxHeight: '100%',
  },
  title: { ...words.body, fontSize: size.title, letterSpacing: -1, marginBottom: space.small, fontWeight: '800' },
  button: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', padding: space.small },
  main: { minHeight: size.button, borderRadius: size.button / 2, backgroundColor: color.press },
  label: { ...words.body, color: color.press, fontWeight: '800' },
})
