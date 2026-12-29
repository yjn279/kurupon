import * as Haptics from 'expo-haptics'
import { useEffect, useState } from 'react'
import { AccessibilityInfo, useWindowDimensions } from 'react-native'
import { ApiError, type Recipe } from '@/lib'

export type SceneItem = { id: string; recipe: Recipe; silhouette: boolean; label: string; sub: string }
export type Feedback = 'tick' | 'thud' | 'pop' | 'soft'

const strength = {
  tick: Haptics.ImpactFeedbackStyle.Rigid,
  thud: Haptics.ImpactFeedbackStyle.Heavy,
  pop: Haptics.ImpactFeedbackStyle.Medium,
  soft: Haptics.ImpactFeedbackStyle.Soft,
}
export function useScene(setError: (error: ApiError) => void) {
  const { fontScale } = useWindowDimensions()
  const [reduceMotion, setReduceMotion] = useState(false)
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion)
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => subscription.remove()
  }, [])
  return {
    fontScale,
    reduceMotion,
    onHaptic: async (kind: Feedback) => Haptics.impactAsync(strength[kind]),
    onError: async (message: string) => setError(new ApiError('unexpected', { cause: message })),
    dom: { style: { flex: 1 }, scrollEnabled: false },
  }
}
