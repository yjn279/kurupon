import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { ApiError, listCapsules, openCapsule, type Capsule, type Item } from '@/lib'
import ItemStage from '@/scenes/ItemStage'
import { Screen } from '@/ui/Controls'
import { useScene } from '@/ui/scene'
import { Trouble } from '@/ui/Trouble'
import { Unopened } from '@/ui/Unopened'

export default function CapsuleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [capsule, setCapsule] = useState<Capsule>()
  const [item, setItem] = useState<Item>()
  const [error, setError] = useState<ApiError>()
  const [height, setHeight] = useState(0)
  const [shelf, setShelf] = useState(false)
  const scene = useScene(setError)
  const load = useCallback(async () => {
    setError(undefined)
    try {
      const found = (await listCapsules()).find((c) => c.id === id)
      if (!found) throw new ApiError('not_owned')
      setCapsule(found)
    } catch (e) {
      setError(e as ApiError)
    }
  }, [id])
  useEffect(() => {
    void load()
  }, [load])
  async function open() {
    setError(undefined)
    try {
      setItem(await openCapsule(id))
    } catch (e) {
      setError(e as ApiError)
    }
  }
  return (
    <Screen title={capsule?.machineName ?? ''}>
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {error ? (
          <Trouble error={error} onRetry={capsule ? open : load} />
        ) : (
          capsule &&
          height > 0 && (
            <ItemStage
              {...scene}
              height={height}
              capsuleColor={capsule.color}
              making={false}
              item={
                item
                  ? {
                      id: item.id,
                      recipe: item.recipe,
                      label: item.name!,
                      silhouette: false,
                      sub: item.owned > 1 ? `これで${item.owned}個目` : '',
                    }
                  : null
              }
              secret={item?.secret}
              onTwisted={open}
              onAgain={async () => router.replace({ pathname: '/machine/[id]', params: { id: capsule.machineId } })}
              onShelf={async () => setShelf(true)}
            />
          )
        )}
      </View>
      {shelf && <Unopened close={() => setShelf(false)} />}
    </Screen>
  )
}
