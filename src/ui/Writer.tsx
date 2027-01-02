import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { launchImageLibraryAsync } from 'expo-image-picker'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Pressable,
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
import { isPhoto } from '../../server/recipe/format.ts'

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

/** 個数を選ぶ1列。undefined は、おまかせ */
export function Choice({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: number[]
  value?: number
  onChange: (value?: number) => void
}) {
  return (
    <View style={styles.choice}>
      <Text style={[styles.choiceName, styles.choiceLabel]}>{label}</Text>
      {[undefined, ...options].map((option) => (
        <Pressable
          key={option ?? 'auto'}
          accessibilityRole="button"
          accessibilityLabel={`${label} ${option ?? 'おまかせ'}`}
          aria-selected={option === value}
          style={[styles.option, option !== undefined && { flex: 1 }, option === value && styles.chosen]}
          onPress={() => onChange(option)}
        >
          <Text style={[styles.choiceName, option === value && { color: color.onPress }]}>{option ?? 'おまかせ'}</Text>
        </Pressable>
      ))}
    </View>
  )
}

/** 添える写真の、長い辺の上限 */
const PHOTO_EDGE = 1024

/** 写真の一覧から1枚選んで、送る形（base64 の JPEG）にする。選ばずに閉じたら undefined */
async function pickPhoto() {
  const { assets } = await launchImageLibraryAsync({ mediaTypes: ['images'] })
  if (!assets) return
  // 縮めて描き直すので、撮影場所などの情報は残らない
  const bounds = { maxWidth: PHOTO_EDGE, maxHeight: PHOTO_EDGE }
  const image = await ImageManipulator.manipulate(assets[0].uri, bounds).renderAsync()
  // 細かい模様の写真は、画質を下げて上限に収める
  for (const compress of [0.8, 0.5]) {
    const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress, base64: true })
    if (isPhoto(base64)) return base64
  }
  throw new Error('写真が上限に収まりません')
}

/** 言葉を1つ書く */
export function Writer({
  title,
  value,
  onChange,
  max,
  placeholder,
  note,
  action,
  photo,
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
  /** 手がかりの写真を1枚添えられる */
  photo?: { value?: string; onChange: (value?: string) => void }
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
  /** 写真を用意している間は、写真なしで送らないように、押せなくする */
  const [picking, setPicking] = useState(false)
  const [unread, setUnread] = useState(false)
  /** 閉じた画面で選んだ写真は捨てる */
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  async function attach() {
    setPicking(true)
    setUnread(false)
    try {
      const picked = await pickPhoto()
      if (picked && open.current) photo!.onChange(picked)
    } catch (error) {
      console.warn('写真を読み込めませんでした', error)
      setUnread(true)
    }
    setPicking(false)
  }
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
        <Text style={styles.title}>{confirm.title}</Text>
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
            <Text style={words.note}>{over > 0 ? `${max}文字まで。あと${over}文字、けずってください` : note}</Text>
          )}
          <Button
            primary
            label={action}
            disabled={!text || over > 0 || picking}
            onPress={() => (confirm ? setAsking(true) : onDone(text))}
          />
        </>
      }
    >
      <Text style={styles.title}>{title}</Text>
      <Field
        autoFocus
        accessibilityLabel={title}
        value={value}
        onChangeText={(next) => onChange(next.replaceAll('\n', ''))}
        placeholder={placeholder}
        // 長い言葉は、1度に見渡せる大きさにする
        style={value.length > max / 2 && { fontSize: size.screen }}
      />
      {photo ? (
        <>
          <View style={styles.extras}>
            {children}
            {photo.value ? (
              <Pressable accessibilityRole="button" accessibilityLabel="写真を外す" onPress={() => photo.onChange()}>
                <Image source={{ uri: `data:image/jpeg;base64,${photo.value}` }} style={styles.photo} />
                <View style={styles.remove}>
                  <Text style={styles.cross} allowFontScaling={false}>×</Text>
                </View>
              </Pressable>
            ) : (
              <Button label="写真を添える" disabled={picking} onPress={attach} />
            )}
          </View>
          {unread && (
            <Text style={words.note} accessibilityRole="alert">
              写真を読み込めませんでした
            </Text>
          )}
        </>
      ) : (
        children
      )}
    </Page>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: space.side, paddingLeft: 4 },
  body: { flexGrow: 1, justifyContent: 'center', gap: space.small, paddingHorizontal: space.side },
  title: {
    ...words.body,
    fontSize: size.title,
    letterSpacing: -1,
    fontWeight: '700',
  },
  field: {
    color: color.ink,
    fontSize: size.title,
    fontWeight: '700',
    textAlign: 'center',
    paddingVertical: space.small,
    borderBottomWidth: 2,
    borderBottomColor: color.press,
    outlineColor: 'transparent',
  },
  foot: { paddingHorizontal: space.side, paddingTop: space.small, gap: space.small },
  extras: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: space.medium,
    rowGap: space.small,
  },
  photo: { width: 72, height: 72, borderRadius: space.medium },
  remove: {
    position: 'absolute',
    top: -space.small,
    right: -space.small,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.ink,
  },
  cross: { color: color.white, fontSize: size.body, lineHeight: size.body + 2, fontWeight: '700' },
  choice: { flexDirection: 'row', alignItems: 'center' },
  choiceName: { color: color.ink, fontSize: size.note, fontWeight: '600' },
  // 2つの列の、選ぶ位置をそろえる
  choiceLabel: { minWidth: 88 },
  option: {
    minHeight: 44,
    paddingHorizontal: space.small,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  chosen: { backgroundColor: color.press },
})
