import { useState, type ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { BackButton, Button, words } from './Controls'
import { color, size, space } from './theme'

/** 画面いっぱいに重ねる1枚。foot は、キーボードが出ている間も、そのすぐ上に見える */
export function Page({
  onClose,
  tools,
  foot,
  children,
}: {
  onClose: () => void
  tools?: ReactNode
  foot: ReactNode
  children: ReactNode
}) {
  const { bottom, top } = useSafeAreaInsets()
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      {/* 下の余白はキーボードに隠れるので、その分は持ち上げない */}
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-bottom} style={styles.page}>
        <View style={{ flex: 1, paddingTop: Math.max(space.side, top), paddingBottom: Math.max(space.medium, bottom) }}>
          <View style={styles.header}>
            <BackButton onPress={onClose} />
            {tools}
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
            <View style={styles.body}>{children}</View>
          </ScrollView>
          <View style={styles.foot}>{foot}</View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

export const Field = (props: TextInputProps) => (
  <TextInput
    // 改行は入れず、キーボードを閉じる
    multiline
    submitBehavior="blurAndSubmit"
    returnKeyType="done"
    placeholderTextColor={color.quiet}
    selectionColor={color.press}
    {...props}
    style={[styles.field, props.style]}
  />
)

/** 言葉を1つ書く */
export function Writer({
  title,
  value,
  onChange,
  max,
  placeholder,
  note,
  action,
  tools,
  confirm,
  onDone,
  onClose,
  children,
}: {
  title: string
  value: string
  onChange: (value: string) => void
  /** 文字の数の上限 */
  max: number
  placeholder?: string
  /** 押す前に知っておくこと */
  note?: string
  action: string
  tools?: ReactNode
  /** 押した後に、もう1度確かめること */
  confirm?: {
    title: string
    body: string
    note: string
    action: string
    back: string
  }
  onDone: (value: string) => void
  onClose: () => void
  children?: ReactNode
}) {
  const [asking, setAsking] = useState(false)
  const text = value.trim()
  const over = [...text].length - max
  if (asking && confirm)
    return (
      <Page
        onClose={() => setAsking(false)}
        foot={
          <>
            <Button primary label={confirm.action} onPress={() => onDone(text)} />
            <Button label={confirm.back} onPress={() => setAsking(false)} />
          </>
        }
      >
        <Text style={styles.title} accessibilityRole="header">
          {confirm.title}
        </Text>
        <Text style={words.body}>{confirm.body}</Text>
        <Text style={words.note}>{confirm.note}</Text>
      </Page>
    )
  return (
    <Page
      onClose={onClose}
      tools={tools}
      foot={
        <>
          {(over > 0 || note) && (
            <Text style={words.note} accessibilityLiveRegion="polite">
              {over > 0 ? `${max}文字まで。あと${over}文字、けずってください` : note}
            </Text>
          )}
          <Button
            primary
            label={action}
            disabled={!text || over > 0}
            onPress={() => (confirm ? setAsking(true) : onDone(text))}
          />
        </>
      }
    >
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      <Field
        autoFocus
        accessibilityLabel={title}
        value={value}
        onChangeText={(next) => onChange(next.replaceAll('\n', ''))}
        placeholder={placeholder}
        // 長い言葉は、1度に見渡せる大きさにする
        style={value.length > max / 2 && { fontSize: size.screen }}
      />
      {children}
    </Page>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: space.side },
  body: { flexGrow: 1, justifyContent: 'center', gap: space.small, paddingHorizontal: space.side },
  title: {
    ...words.body,
    fontSize: size.title,
    letterSpacing: -1,
    fontWeight: '800',
  },
  field: {
    color: color.ink,
    fontSize: size.title,
    fontWeight: '800',
    textAlign: 'center',
    paddingVertical: space.small,
    borderBottomWidth: 2,
    borderBottomColor: color.press,
    outlineColor: 'transparent',
  },
  foot: { paddingHorizontal: space.side, paddingTop: space.small, gap: space.small },
})
