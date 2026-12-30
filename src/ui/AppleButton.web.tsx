import { Pressable, Text } from 'react-native'
import { words } from './Controls'
import { color, size } from './theme'

/** 確認用の Web の代役。iPhone では標準のボタンが出る */
export function AppleButton({ onPress, disabled }: { onPress: () => void; disabled: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{ height: size.button, borderRadius: size.button / 2, justifyContent: 'center', backgroundColor: '#000' }}
    >
      <Text style={[words.body, { color: color.onPress }]}>Appleでサインイン</Text>
    </Pressable>
  )
}
