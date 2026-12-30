import {
  AppleAuthenticationButton,
  AppleAuthenticationButtonStyle,
  AppleAuthenticationButtonType,
} from 'expo-apple-authentication'
import { View } from 'react-native'
import { size } from './theme'

/** Apple の決まりどおりの標準のボタン。サインインの処理は @/lib が持つ */
export function AppleButton({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  return (
    <View pointerEvents={disabled ? 'none' : 'auto'} style={{ opacity: disabled ? 0.5 : 1 }}>
      <AppleAuthenticationButton
        buttonType={AppleAuthenticationButtonType.SIGN_IN}
        buttonStyle={AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={size.button / 2}
        style={{ height: size.button }}
        onPress={onPress}
      />
    </View>
  )
}
