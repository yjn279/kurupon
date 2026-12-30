import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { color, size, space } from './theme'

export function Button({
  label,
  onPress,
  primary,
  erase,
  disabled,
  busy,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  /** 元に戻せない削除 */
  erase?: boolean
  disabled?: boolean
  /** 押した後の返事を待っている */
  busy?: boolean
}) {
  const off = disabled || busy
  return (
    <Pressable
      accessibilityRole="button"
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.main,
        erase && { backgroundColor: color.erase },
        primary && off && { backgroundColor: color.line },
        (pressed || (off && !primary)) && { opacity: 0.76 },
      ]}
    >
      <Text style={[styles.label, primary && { color: off ? color.ink : color.onPress }]}>
        {busy ? '確認中…' : label}
      </Text>
    </Pressable>
  )
}

export function Sheet({
  title,
  children,
  close,
  afterClose,
  busy,
}: {
  title: string
  children: ReactNode
  close: () => void
  afterClose?: ReactNode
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
            <Button label="閉じる" primary={!!afterClose} onPress={close} disabled={busy} />
            {afterClose}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

/** 初めて取ってくる間 */
export const Waiting = () => (
  <View style={styles.waiting} accessibilityLiveRegion="polite">
    <View style={styles.shadow} />
    <Text style={words.note}>機械を、はこんでいます</Text>
  </View>
)

export const BackButton = ({ onPress }: { onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel="もどる" style={styles.back} onPress={onPress}>
    <View style={styles.chevron} />
  </Pressable>
)

const leave = () => (router.canGoBack() ? router.back() : router.replace('/'))

export function Screen({
  title,
  tools,
  reading,
  onBack = leave,
  children,
}: {
  title: string
  tools?: ReactNode
  /** 長い文章。画面名の下に線を引き、中身を画面の下端まで流す */
  reading?: boolean
  onBack?: () => void
  children: ReactNode
}) {
  const { bottom, top } = useSafeAreaInsets()
  return (
    <View
      style={{
        flex: 1,
        paddingTop: Math.max(space.side, top),
        paddingBottom: reading ? 0 : Math.max(space.medium, bottom),
      }}
    >
      <View style={[styles.header, reading && styles.line]}>
        <BackButton onPress={onBack} />
        <Text style={styles.name} accessibilityRole="header">
          {title}
        </Text>
        {tools}
      </View>
      {children}
    </View>
  )
}

/** 言葉の途中で折り返さない案内。渡した区切りでだけ折り返す */
export function Phrases({ parts, note }: { parts: string[]; note?: boolean }) {
  return (
    <View accessible accessibilityLabel={parts.join('')} style={styles.phrases}>
      {parts.map((part) => (
        <Text key={part} style={note ? words.note : words.body}>
          {part}
        </Text>
      ))}
    </View>
  )
}

export const words = StyleSheet.create({
  body: { textAlign: 'center', color: color.ink, fontWeight: '700', fontSize: size.body },
  note: { textAlign: 'center', color: color.quiet, fontWeight: '600', fontSize: size.machine },
})
const styles = StyleSheet.create({
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.large },
  shadow: { width: 120, height: 34, borderRadius: 60, backgroundColor: color.line },
  phrases: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', paddingRight: space.side },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.line },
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
