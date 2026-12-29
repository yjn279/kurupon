import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { ApiError, listMachines, newId, offerTrade, type Item, type Machine } from '@/lib'
import ItemsStage from '@/scenes/ItemsStage'
import ItemStage from '@/scenes/ItemStage'
import { Button, Screen, words as text } from '@/ui/Controls'
import { getting, giving, toScene } from '@/ui/items'
import { useScene } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { SignIn } from '@/ui/Shop'
import { space } from '@/ui/theme'
import { Notice, Trouble } from '@/ui/Trouble'

const words = {
  ask: {
    title: 'これで、いい？',
    note: 'だれかが応じたら、入れ替わります。\n取り消しは、いつでもどうぞ。',
    action: '交換に出す',
    back: '選びなおす',
  },
  busy: { title: '出しています', note: '', action: '交換に出す' },
  unsure: {
    title: '電波が切れました',
    note: '出せたかどうか、まだ分かりません。\nつながったら、確かめられます。',
    action: '確かめる',
  },
}

/** 持っている品を眺め、交換に出す */
export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { me } = useSession()
  const [machines, setMachines] = useState<Machine[]>()
  const [height, setHeight] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [want, setWant] = useState<Item>()
  const [step, setStep] = useState<keyof typeof words>('ask')
  const [signIn, setSignIn] = useState(false)
  const [error, setError] = useState<ApiError>()
  const [notice, setNotice] = useState<ApiError>()
  const scene = useScene(setError)
  const load = useCallback(async () => {
    setError(undefined)
    try {
      const list = await listMachines()
      if (!list.some(({ items }) => items.some((item) => item.id === id && item.owned))) {
        throw new ApiError('not_owned')
      }
      setMachines(list)
    } catch (e) {
      setError(e as ApiError)
    }
  }, [id])
  useEffect(() => {
    void load()
  }, [load])

  const machine = machines?.find(({ items }) => items.some((item) => item.id === id))
  const item = machine?.items.find((one) => one.id === id)

  const offered = () => router.dismissTo('/trade')
  /** 返事が届かなかったとき、出している数で、出せたかを確かめる */
  async function settle(before: Item) {
    try {
      const now = (await listMachines()).flatMap(({ items }) => items).find((one) => one.id === id)
      if (now && now.offered > before.offered) return offered()
      setStep('ask')
      setNotice(new ApiError('network'))
    } catch {
      setStep('unsure')
    }
  }
  async function offer(give: Item) {
    setNotice(undefined)
    setStep('busy')
    if (step === 'unsure') return settle(give)
    try {
      await offerTrade(newId(), give.id, want!.id)
      offered()
    } catch (e) {
      const { code } = e as ApiError
      if (code === 'network' || code === 'unexpected') return settle(give)
      setWant(undefined)
      setNotice(e as ApiError)
      await load()
    }
  }

  const spare = item && item.owned > item.offered
  const live = machine?.status === 'live'
  return (
    <Screen
      title={choosing ? 'なにが、ほしい？' : (machine?.name ?? '')}
      onBack={choosing ? () => (want && step === 'ask' ? setWant(undefined) : setChoosing(false)) : undefined}
    >
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {error ? (
          <Trouble error={error} onRetry={load} />
        ) : (
          item &&
          height > 0 &&
          (choosing ? (
            <ItemsStage
              {...scene}
              height={height}
              from={toScene(item)}
              lead="と、とりかえる品は？"
              groups={machines!
                .filter(({ status }) => status === 'live')
                .map(({ id, name, items }) => ({
                  id,
                  label: name,
                  sub: '',
                  items: items.filter((one) => one.id !== item.id).map((one) => toScene(one)),
                }))}
              swap={
                want && { ...words[step], give: giving(item), get: getting(want), busy: step === 'busy', done: false }
              }
              onPick={async (id) => {
                setStep('ask')
                setWant(machines!.flatMap(({ items }) => items).find((one) => one.id === id))
              }}
              onSwap={() => offer(item)}
              onBack={async () => setWant(undefined)}
            />
          ) : (
            <ItemStage
              {...scene}
              height={height}
              capsuleColor={null}
              making={false}
              item={toScene(item, `手元に${item.owned}個`)}
              secret={item.secret}
              onTwisted={async () => {}}
            />
          ))
        )}
      </View>
      {item && !error && !choosing && (
        <View style={{ paddingHorizontal: space.side, gap: space.small }}>
          {live && spare ? (
            <Button primary label="交換に出す" onPress={() => (me.anonymous ? setSignIn(true) : setChoosing(true))} />
          ) : (
            <>
              <Text style={text.note}>
                {live ? 'お相手を待っています' : '機械が店じまいしたので、交換には出せません'}
              </Text>
              {live && <Button primary label="こうかんを見る" onPress={() => router.dismissTo('/trade')} />}
            </>
          )}
        </View>
      )}
      {signIn && (
        <SignIn
          close={() => setSignIn(false)}
          onSignedIn={() => {
            setSignIn(false)
            void load()
          }}
        />
      )}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}
