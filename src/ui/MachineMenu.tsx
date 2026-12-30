import { router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { ApiError, blockCreator, reportMachine } from '@/lib'
import { Button, Sheet, words } from './Controls'
import { messages } from './messages'

export function MachineMenu({ id }: { id: string }) {
  const [mode, setMode] = useState<'menu' | 'block' | 'reported'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError>()
  async function submit() {
    setBusy(true)
    setError(undefined)
    try {
      if (mode === 'block') {
        await blockCreator(id)
        setMode(undefined)
        router.dismissTo('/')
      } else {
        await reportMachine(id)
        setMode('reported')
      }
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  const block = <Button label="作った人をブロック" disabled={busy} onPress={() => setMode('block')} />
  return (
    <>
      <Button
        label="その他"
        onPress={() => {
          setMode('menu')
          setError(undefined)
        }}
      />
      {mode && (
        <Sheet
          title={mode === 'block' ? 'ブロックしますか？' : 'この機械について'}
          busy={busy}
          afterClose={mode === 'reported' && block}
          close={() => setMode(undefined)}
        >
          {mode === 'block' ? (
            <>
              <Text style={words.body}>この人の機械と、その品の交換を隠します。取り消せません。</Text>
              <Text style={words.note}>手元に品やカプセルがある機械は残り、まわせます。</Text>
              <Button label="ブロックする" primary onPress={submit} disabled={busy} />
            </>
          ) : mode === 'reported' ? (
            <Text style={words.body} accessibilityRole="alert">
              通報を受け取りました。
            </Text>
          ) : (
            <>
              <Button label="この機械を通報" disabled={busy} onPress={submit} />
              {block}
            </>
          )}
          {error && (
            <Text style={words.body} accessibilityRole="alert">
              {messages[error.code]}
            </Text>
          )}
        </Sheet>
      )}
    </>
  )
}
