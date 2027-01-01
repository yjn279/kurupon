import { Stack } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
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

/** 下から重ねる1枚。下へ送ると閉じる。通信中は閉じない */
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
  const { bottom } = useSafeAreaInsets()
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal={!busy}
      onRequestClose={() => {
        if (!busy) close()
      }}
    >
      <ScrollView
        style={styles.sheet}
        contentContainerStyle={[styles.page, { paddingBottom: bottom + space.medium }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.title}>{title}</Text>
        {children}
      </ScrollView>
    </Modal>
  )
}

/** 初めて取ってくる間 */
export const Waiting = () => (
  <View style={styles.waiting}>
    <View style={styles.shadow} />
    <Text style={words.note}>機械を、はこんでいます</Text>
  </View>
)

export const BackButton = ({ onPress }: { onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel="もどる" style={styles.back} onPress={onPress}>
    <View style={styles.chevron} />
  </Pressable>
)

/** 上に標準の帯（戻る、画面名、tools）がある画面。onBack は、画面の中で一段戻る所で渡す */
export function Screen({
  title,
  tools,
  reading,
  onBack,
  children,
}: {
  title: string
  tools?: ReactNode
  /** 長い文章。中身を画面の下端まで流す */
  reading?: boolean
  onBack?: () => void
  children: ReactNode
}) {
  const { bottom } = useSafeAreaInsets()
  const top = useHeaderHeight()
  return (
    <View style={{ flex: 1, paddingTop: top, paddingBottom: reading ? 0 : Math.max(space.medium, bottom) }}>
      <Stack.Screen
        options={{
          title,
          headerBackVisible: !onBack,
          headerLeft: onBack && (() => <BackButton onPress={onBack} />),
          headerRight: tools ? () => <View style={styles.tools}>{tools}</View> : undefined,
        }}
      />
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
  body: { textAlign: 'center', color: color.ink, fontWeight: '600', fontSize: size.body },
  note: { textAlign: 'center', color: color.quiet, fontWeight: '600', fontSize: size.machine },
})
const styles = StyleSheet.create({
  waiting: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.large },
  shadow: { width: 120, height: 34, borderRadius: 60, backgroundColor: color.line },
  phrases: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  tools: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.small },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  chevron: {
    width: 13,
    height: 13,
    borderLeftWidth: 2.5,
    borderBottomWidth: 2.5,
    borderColor: color.ink,
    transform: [{ rotate: '45deg' }],
  },
  sheet: { flex: 1, backgroundColor: color.ground },
  page: { gap: space.medium, padding: space.side, paddingTop: space.large },
  title: { ...words.body, fontSize: size.title, letterSpacing: -1, marginBottom: space.small, fontWeight: '700' },
  button: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', padding: space.small },
  main: { minHeight: size.button, borderRadius: size.button / 2, backgroundColor: color.press },
  label: { ...words.body, color: color.press, fontWeight: '700' },
})
