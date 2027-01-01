import { router } from 'expo-router'
import { useState } from 'react'
import { Text } from 'react-native'
import { ApiError, blockCreator, reportMachine } from '@/lib'
import { Button, More, Phrases, words } from './Controls'
import { relist } from './listing'
import { blockParts, messages } from './messages'
import { Confirm, Sheet } from './Sheet'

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
        relist()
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
  const failed = error && (
    <Text style={words.body} accessibilityRole="alert">
      {messages[error.code]}
    </Text>
  )
  return (
    <>
      <More
        onPress={() => {
          setMode('menu')
          setError(undefined)
        }}
      />
      {mode === 'block' ? (
        <Confirm title="ブロックしますか？" action="ブロックする" busy={busy} onAction={submit} close={() => setMode(undefined)}>
          <Phrases parts={blockParts} />
          <Phrases note parts={['品やカプセルがある', '機械は残り、', 'まわせます。']} />
          {failed}
        </Confirm>
      ) : (
        mode && (
          <Sheet title="この機械について" busy={busy} close={() => setMode(undefined)}>
            {mode === 'reported' ? (
              <Text style={words.body} accessibilityRole="alert">
                通報を受け取りました。
              </Text>
            ) : (
              <Button label="この機械を通報" disabled={busy} onPress={submit} />
            )}
            <Button label="作った人をブロック" disabled={busy} onPress={() => setMode('block')} />
            {failed}
          </Sheet>
        )
      )}
    </>
  )
}
