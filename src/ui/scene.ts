import Constants from 'expo-constants'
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
export function useReduceMotion() {
  const [reduceMotion, setReduceMotion] = useState(false)
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion)
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion)
    return () => subscription.remove()
  }, [])
  return reduceMotion
}

export function useScene(setError: (error: ApiError) => void) {
  const { fontScale } = useWindowDimensions()
  const reduceMotion = useReduceMotion()
  return {
    drawing: Constants.expoConfig!.extra!.drawing as string,
    fontScale,
    reduceMotion,
    onHaptic: async (kind: Feedback) => Haptics.impactAsync(strength[kind]),
    onError: async (message: string) => setError(new ApiError('unexpected', { cause: message })),
    dom: {
      style: { flex: 1 },
      scrollEnabled: false,
      // 画面の側が余白を取った中に置くので、部品の中でもう一度空けない
      contentInsetAdjustmentBehavior: 'never' as const,
      automaticallyAdjustContentInsets: false,
      // 指を離す前の操作でも音を鳴らす
      mediaPlaybackRequiresUserAction: false,
    },
  }
}
