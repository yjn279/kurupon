import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { ApiError, listCapsules, type Capsule } from '@/lib'
import ItemStage from '@/scenes/ItemStage'
import { Screen } from '@/ui/Controls'
import { useWaiting } from '@/ui/loaded'
import { openingMessage } from '@/ui/messages'
import { useOpening } from '@/ui/opening'
import { useScene } from '@/ui/scene'
import { Tilted } from '@/ui/tilt'
import { Notice, Trouble } from '@/ui/Trouble'

/** 回したときに開けなかったカプセルを、あとから開ける */
export default function CapsuleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const [capsule, setCapsule] = useState<Capsule>()
  const [error, setError] = useState<ApiError>()
  const [notice, setNotice] = useState<ApiError>()
  const [height, setHeight] = useState(0)
  const opening = useOpening(id, setNotice)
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
  useWaiting(!capsule && !error)
  useEffect(() => {
    void load()
  }, [load])
  return (
    <Screen title={capsule?.machineName ?? ''}>
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {error ? (
          <Trouble error={error} onRetry={load} />
        ) : (
          capsule &&
          height > 0 && (
            <Tilted recipe={opening.item?.recipe}>
              {(ref) => (
                <ItemStage
                  ref={ref}
                  {...scene}
                  {...opening}
                  height={height}
                  capsuleColor={capsule.color}
                  making={false}
                  onAgain={async () => router.replace({ pathname: '/machine/[id]', params: { id: capsule.machineId } })}
                  onPull={async () => router.dismissTo('/shelf')}
                />
              )}
            </Tilted>
          )
        )}
      </View>
      {notice && <Notice say={openingMessage(notice)} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}
