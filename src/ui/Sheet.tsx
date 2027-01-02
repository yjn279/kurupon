import { useEffect, useState, type ReactNode } from 'react'
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import { GestureDetector, GestureHandlerRootView, useNativeGesture, usePanGesture } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, words } from './Controls'
import { Glass } from './Glass'
import { useReduceMotion } from './scene'
import { color, motion, space } from './theme'
import { Notices } from './Trouble'

/** 下に浮かぶ、中身の高さの1枚。下へ送るか、外側を押すと閉じる。通信中は閉じない */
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
  const { height } = useWindowDimensions()
  const { top } = useSafeAreaInsets()
  const still = useReduceMotion()
  /** 定位置から下へずれている長さ */
  const [down] = useState(() => new Animated.Value(height))
  const settle = () => Animated.spring(down, { toValue: 0, bounciness: 0, useNativeDriver: true }).start()
  useEffect(() => {
    if (still) down.setValue(0)
    else settle()
  }, [still])
  function dismiss() {
    if (busy) return
    Animated.timing(down, { toValue: height, duration: still ? 0 : motion.appear, useNativeDriver: true }).start(close)
  }
  /** 中を先頭より下へ送っている間は、下へのなぞりは中の送りに使う */
  const [scrolled, setScrolled] = useState(false)
  const scroll = useNativeGesture({})
  // ボタンの上から始めても、動き出せば、ボタンは押されない。中の送りは、下へのなぞりでないと分かってから始める
  const drag = usePanGesture({
    block: scroll,
    runOnJS: true,
    enabled: !busy && !scrolled,
    activeOffsetY: 8,
    failOffsetY: -8,
    onUpdate: ({ translationY }) => down.setValue(Math.max(0, translationY)),
    onDeactivate: ({ translationY, velocityY, canceled }) => {
      if (!canceled && (translationY > 80 || velocityY > 800)) dismiss()
      else settle()
    },
  })
  return (
    <Modal visible transparent animationType="fade" onRequestClose={dismiss}>
      <GestureHandlerRootView>
        <Pressable style={styles.shade} onPress={dismiss} />
        <KeyboardAvoidingView behavior="padding" style={[styles.over, { paddingTop: top }]}>
          <GestureDetector gesture={drag}>
            <Animated.View style={[styles.card, { maxHeight: height * 0.9, transform: [{ translateY: down }] }]}>
              <Glass style={styles.glass}>
                {/* 文字が読めるように、ガラスに白を重ねる */}
                <View style={styles.veil}>
                  <View style={styles.grip} />
                  <GestureDetector gesture={scroll}>
                    <ScrollView
                      style={styles.scroll}
                      contentContainerStyle={styles.page}
                      bounces={false}
                      keyboardShouldPersistTaps="handled"
                      scrollEventThrottle={16}
                      onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > 0)}
                    >
                      <Text style={words.title}>{title}</Text>
                      {children}
                    </ScrollView>
                  </GestureDetector>
                </View>
              </Glass>
            </Animated.View>
          </GestureDetector>
        </KeyboardAvoidingView>
        {/* Modal は根の知らせより手前に出るので、開いている間はここに出す */}
        <Notices />
      </GestureHandlerRootView>
    </Modal>
  )
}

/** 取り消せない事や相手に影響する事の前に、確かめる1枚。children は、何が起きるか */
export function Confirm({
  title,
  children,
  action,
  onAction,
  erase,
  busy,
  unsure,
  close,
}: {
  title: string
  children?: ReactNode
  action: string
  onAction: () => void
  /** 元に戻せない削除 */
  erase?: boolean
  busy?: boolean
  /** 済んだか分からず、確かめる所。引き返せるとは言えない */
  unsure?: boolean
  close: () => void
}) {
  return (
    <Sheet title={title} close={close} busy={busy}>
      {children}
      <View>
        <Button primary erase={erase} label={action} busy={busy} onPress={onAction} />
        {!unsure && <Button label="やめておく" disabled={busy} onPress={close} />}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  shade: { ...StyleSheet.absoluteFill, backgroundColor: color.shade },
  over: { flex: 1, justifyContent: 'flex-end', pointerEvents: 'box-none' },
  card: { flexShrink: 1, width: '100%', maxWidth: 480, alignSelf: 'center', paddingHorizontal: space.small, marginBottom: space.small },
  glass: { flexShrink: 1, borderRadius: 34, overflow: 'hidden' },
  veil: { flexShrink: 1, backgroundColor: color.veil },
  grip: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, marginTop: space.small, backgroundColor: color.line },
  scroll: { flexGrow: 0 },
  page: { gap: space.medium, padding: space.side, paddingTop: space.medium },
})
