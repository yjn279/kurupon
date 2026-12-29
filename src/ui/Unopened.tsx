import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { Text } from 'react-native'
import { listCapsules, listMachines, type ApiError, type Capsule, type Machine } from '@/lib'
import { Button, Sheet, words } from './Controls'
import { messages } from './messages'

export function Unopened({ close }: { close: () => void }) {
  const [capsules, setCapsules] = useState<Capsule[]>([])
  const [sets, setSets] = useState<Machine[]>([])
  const [error, setError] = useState<ApiError>()
  useEffect(() => {
    void Promise.all([listCapsules().then(setCapsules), listMachines().then(setSets)]).catch(setError)
  }, [])
  return (
    <Sheet title="たな" close={close}>
      {error && (
        <Text style={words.body} accessibilityRole="alert">
          {messages[error.code]}
        </Text>
      )}
      {capsules.length > 0 && <Text style={words.body}>あけてないカプセル</Text>}
      {capsules.map(({ id, machineName }) => (
        <Button
          key={id}
          label={machineName + ' をあける'}
          onPress={() => {
            close()
            router.push({ pathname: '/capsule/[id]', params: { id } })
          }}
        />
      ))}
      {sets.map((set) => {
        const owned = set.items.filter((item) => item.owned)
        return (
          owned.length > 0 && (
            <Text key={set.id} style={words.body}>
              {set.name}
              {'\n'}
              <Text style={words.note}>{owned.map((item) => item.name + ' ×' + item.owned).join('　')}</Text>
            </Text>
          )
        )
      })}
    </Sheet>
  )
}
