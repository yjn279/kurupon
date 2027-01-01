import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ApiError, myMachines, newId, offerTrade, replyLost, type Item } from '@/lib'
import ItemsStage from '@/scenes/ItemsStage'
import ItemStage from '@/scenes/ItemStage'
import { Button, Screen, words as text } from '@/ui/Controls'
import { Glass } from '@/ui/Glass'
import { farewell, getting, giving, toScene } from '@/ui/items'
import { useLoaded } from '@/ui/loaded'
import { messages } from '@/ui/messages'
import { buzz } from '@/ui/scene'
import { useSession } from '@/ui/session'
import { SignIn } from '@/ui/Shop'
import { color, size, space } from '@/ui/theme'
import { Tilted } from '@/ui/tilt'
import { Notice, Trouble } from '@/ui/Trouble'

const ask = {
  title: '交換に出しますか？',
  note: '相手が応じるまでは、取り消せます。\n入れ替わったら、戻せません。',
  action: '交換に出す',
  back: '選びなおす',
}
const words = {
  ask,
  busy: { ...ask, title: '出しています' },
  unsure: {
    title: '電波が切れました',
    note: '出せたかどうか、まだ分かりません。\nつながったら、確かめられます。',
    action: '確かめる',
  },
}

/** 持っている品を眺め、交換に出す */
export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { me, tell } = useSession()
  const [height, setHeight] = useState(0)
  const [choosing, setChoosing] = useState(false)
  /** 出す操作1回分。番号は、送り直しても変えない */
  const [offer, setOffer] = useState<{ id: string; want: Item }>()
  const [step, setStep] = useState<keyof typeof words>('ask')
  const [signIn, setSignIn] = useState(false)
  const {
    data: machines,
    load,
    scene,
    trouble,
    notice,
    setNotice,
  } = useLoaded(async () => {
    const list = await myMachines()
    if (!list.some(({ items }) => items.some((item) => item.id === id && item.owned))) throw new ApiError('not_owned')
    return list
  })
  /** 出す画面を開いたままか。離れた人は、返事が届いても動かさない */
  const watching = useRef(false)
  useEffect(() => {
    watching.current = choosing
    return () => {
      watching.current = false
    }
  }, [choosing])

  const machine = machines?.find(({ items }) => items.some((item) => item.id === id))
  const item = machine?.items.find((one) => one.id === id)

  async function send(give: Item) {
    setStep('busy')
    const error = await offerTrade(offer!.id, give.id, offer!.want.id).then(
      () => undefined,
      (e: ApiError) => e,
    )
    if (error && replyLost(error)) {
      if (!watching.current) tell(`${give.name}を出せたかは、\n「こうかん」で分かります。`)
      return setStep('unsure')
    }
    if (!error) buzz('soft')
    if (!error && watching.current) return router.dismissTo('/trade')
    tell(error ? messages[error.code] : `${give.name}を、交換に出しました。`)
    setOffer(undefined)
    setStep('ask')
    await load()
  }

  const spare = item && item.owned > item.offered
  const live = machine?.status === 'live'
  const offerable = !!item && !trouble && !choosing && step === 'ask' && live && spare
  return (
    <Screen
      title={choosing ? 'なにが、ほしい？' : (machine?.name ?? '')}
      onBack={choosing ? () => (offer && step === 'ask' ? setOffer(undefined) : setChoosing(false)) : undefined}
      tools={
        offerable && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="交換に出す"
            style={styles.trade}
            onPress={() => (me.anonymous ? setSignIn(true) : setChoosing(true))}
          >
            <Text style={styles.arrows} allowFontScaling={false}>
              ⇄
            </Text>
          </Pressable>
        )
      }
    >
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {trouble ? (
          <Trouble error={trouble} onRetry={load} />
        ) : (
          item &&
          height > 0 &&
          (choosing ? (
            <ItemsStage
              {...scene}
              height={height}
              from={toScene(item)}
              lead={`${item.name}と、とりかえる品は？`}
              rule="定番は定番と、シークレットはシークレットと"
              groups={machines!
                .filter(({ status }) => status === 'live')
                .map(({ id, name, items }) => ({
                  id,
                  label: name,
                  sub: '',
                  items: items
                    .filter((one) => one.id !== item.id && one.secret === item.secret)
                    .map((one) => ({ ...getting(one), count: one.owned })),
                }))
                .filter(({ items }) => items.length)
                // ほしい品のあるセット、集めかけのセットの順に、先に見せる
                .sort((a, b) => Number(wanted(b)) - Number(wanted(a)) || Number(started(b)) - Number(started(a)))}
              swap={
                offer && {
                  ...words[step],
                  id: offer.id,
                  give: giving(item),
                  get: getting(offer.want),
                  warning: step === 'unsure' ? undefined : farewell(item),
                  busy: step === 'busy',
                  done: false,
                }
              }
              onPick={async (id) =>
                setOffer({ id: newId(), want: machines!.flatMap(({ items }) => items).find((one) => one.id === id)! })
              }
              onSwap={() => send(item)}
              onBack={async () => setOffer(undefined)}
            />
          ) : (
            <Tilted recipe={item.recipe}>
              {(ref) => (
                <ItemStage
                  ref={ref}
                  {...scene}
                  height={height}
                  capsuleColor={null}
                  making={false}
                  item={giving(item)}
                  secret={item.secret}
                  onTwisted={async () => {}}
                />
              )}
            </Tilted>
          ))
        )}
      </View>
      {item && !trouble && !choosing && !offerable && (
        <View style={{ paddingHorizontal: space.side, gap: space.small }}>
          {step !== 'ask' ? (
            <>
              <Text style={text.note}>{words[step].title}</Text>
              <Button primary label="つづきを見る" onPress={() => setChoosing(true)} />
            </>
          ) : live ? (
            <Pressable accessibilityRole="button" style={styles.waiting} onPress={() => router.dismissTo('/trade')}>
              <Glass style={styles.tag}>
                <Text style={text.body}>お相手を待っています ›</Text>
              </Glass>
            </Pressable>
          ) : (
            <Text style={text.note}>機械が店じまいしたので、交換には出せません</Text>
          )}
        </View>
      )}
      {signIn && (
        <SignIn
          close={() => setSignIn(false)}
          onSignedIn={async () => {
            // 引き継いだ後も手元に残る1個があれば、そのまま続ける
            const list = await load()
            const again = list?.flatMap(({ items }) => items).find((one) => one.id === id)
            setChoosing(!!again && again.owned > again.offered)
            setSignIn(false)
          }}
        />
      )}
      {notice && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}

const styles = StyleSheet.create({
  trade: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  arrows: { color: color.ink, fontSize: size.title, fontWeight: '600' },
  waiting: { alignSelf: 'center' },
  tag: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.side, borderRadius: 24 },
})

/** ほしい品があるセットか */
const wanted = ({ items }: { items: { wanted?: boolean }[] }) => items.some((item) => item.wanted)

/** 1つでも持っているセットか */
const started = ({ items }: { items: { count: number }[] }) => items.some(({ count }) => count)
