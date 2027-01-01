import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect'
import { useEffect, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { color } from './theme'

/** iOS 26 より前と Web には、ガラスが無い */
const available = Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable()

/** 中身の上に浮かせる面。ガラスが使えない時と「透明度を下げる」では、白の塗りと細い線にする */
export function Glass({ style, children }: { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  const clear = useTransparency()
  return clear ? (
    <GlassView style={style}>{children}</GlassView>
  ) : (
    <View style={[style, styles.solid]}>{children}</View>
  )
}

/** 透かして見せてよいか。設定が分かるまでは、透かさない */
function useTransparency() {
  const [reduced, setReduced] = useState(true)
  useEffect(() => {
    if (!available) return
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setReduced)
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduced)
    return () => subscription.remove()
  }, [])
  return !reduced
}

const styles = StyleSheet.create({
  solid: { backgroundColor: color.white, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line },
})
