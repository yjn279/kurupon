import { Stack } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import type { ReactNode } from 'react'
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Glass } from './Glass'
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

/** 画面の中に置く、一段戻る丸 */
export const BackButton = ({ onPress }: { onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel="もどる" onPress={onPress}>
    <Glass style={styles.round}>
      <View style={styles.chevron} />
    </Glass>
  </Pressable>
)

/** 帯に置く「⋯」 */
export const More = ({ onPress }: { onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel="その他" hitSlop={8} style={styles.more} onPress={onPress}>
    <Dots />
  </Pressable>
)

export const Dots = () => (
  <View style={styles.dots}>
    <View style={styles.dot} />
    <View style={styles.dot} />
    <View style={styles.dot} />
  </View>
)

/** 押すとなおせる名前 */
export const Name = ({ value, onPress, disabled }: { value: string; onPress: () => void; disabled?: boolean }) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={`名前「${value}」をなおす`}
    disabled={disabled}
    onPress={onPress}
    style={styles.name}
  >
    <Text style={[styles.nameWords, !disabled && styles.editable]}>{value}</Text>
  </Pressable>
)

/** 募集や友だちの申し込みを、やめる前に確かめる1枚 */
export const Quit = ({ title, action, onQuit, close }: { title: string; action: string; onQuit: () => void; close: () => void }) => (
  <Sheet title={title} close={close}>
    <Button primary label={action} onPress={onQuit} />
  </Sheet>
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
          // iOS の帯は標準の項目にして、ほかの戻ると同じ丸にする
          unstable_headerLeftItems:
            onBack &&
            (() => [
              { type: 'button', label: 'もどる', icon: { type: 'sfSymbol', name: 'chevron.backward' }, onPress: onBack },
            ]),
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
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  more: { width: 28, height: 44, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 3 },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: color.ink },
  name: { alignSelf: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: space.side },
  nameWords: { ...words.body, fontSize: size.screen, fontWeight: '700' },
  editable: { borderBottomWidth: 2, borderColor: color.press, paddingBottom: 2 },
  chevron: {
    marginLeft: 4,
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
