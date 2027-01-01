import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { ApiError, blockFriend, friendShelf, nicknameText, removeFriend } from '@/lib'
import ItemsStage from '@/scenes/ItemsStage'
import { Button, More, Phrases, Screen, words } from '@/ui/Controls'
import { wished } from '@/ui/items'
import { useLoaded } from '@/ui/loaded'
import { blockParts, messages } from '@/ui/messages'
import { Confirm, Sheet } from '@/ui/Sheet'
import { Notice, Trouble } from '@/ui/Trouble'
import { relist } from '@/ui/listing'
import { useWant } from '@/ui/want'

/** 友だちの棚。品を押すと「ほしい」が付く */
export default function FriendShelfScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { data, setData, load, scene, trouble, notice, setNotice } = useLoaded(() =>
    friendShelf(id).catch((e: ApiError) => {
      // 友だちでなくなった相手の品は、画面に残さない
      if (e.code === 'friend_unavailable') setData(undefined)
      throw e
    }),
  )
  const [height, setHeight] = useState(0)
  const [menu, setMenu] = useState<'menu' | 'block'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError>()
  const want = useWant(
    (itemId, wanted) =>
      setData(
        (current) =>
          current && {
            ...current,
            machines: current.machines.map((machine) => ({
              ...machine,
              items: machine.items.map((item) => (item.id === itemId ? { ...item, wanted } : item)),
            })),
          },
      ),
    setNotice,
  )

  async function leave(work: (id: string) => Promise<unknown>) {
    setBusy(true)
    setError(undefined)
    try {
      await work(id)
      setMenu(undefined)
      router.back()
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }

  const items = data?.machines.flatMap(({ items }) => items) ?? []
  const failed = error && (
    <Text style={words.body} accessibilityRole="alert">
      {messages[error.code]}
    </Text>
  )
  return (
    <Screen
      title={data ? nicknameText(data.nickname) : ''}
      tools={
        data && (
          <More
            onPress={() => {
              setError(undefined)
              setMenu('menu')
            }}
          />
        )
      }
    >
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {trouble ? (
          <Trouble
            error={trouble}
            {...(trouble.code === 'friend_unavailable'
              ? { retry: '友だちの画面へ', onRetry: () => router.dismissTo('/friends') }
              : { onRetry: load })}
          />
        ) : (
          data &&
          height > 0 && (
            <ItemsStage
              {...scene}
              height={height}
              lead={items.length ? 'ハートは「ほしい」の印。\n交換の一覧で先に並びます。' : 'まだ、からっぽです'}
              wants
              groups={data.machines.map(({ id, name, items }) => ({
                id,
                label: name,
                sub: '',
                items: items.map((item) => ({ ...wished(item), count: 0 })),
              }))}
              onPick={async (itemId) => want(itemId, !items.find((item) => item.id === itemId)!.wanted)}
            />
          )
        )}
      </View>
      {menu === 'block' && (
        <Confirm
          title="ブロックしますか？"
          action="ブロックする"
          busy={busy}
          onAction={() => leave(async (id) => (await blockFriend(id), relist()))}
          close={() => setMenu(undefined)}
        >
          <Phrases parts={blockParts} />
          {failed}
        </Confirm>
      )}
      {menu === 'menu' && (
        <Sheet title="この友だち" busy={busy} close={() => setMenu(undefined)}>
          <Button label="友だちをやめる" disabled={busy} onPress={() => leave(removeFriend)} />
          <Button label="ブロック" disabled={busy} onPress={() => setMenu('block')} />
          {failed}
        </Sheet>
      )}
      {notice && !trouble && <Notice error={notice} onClose={() => setNotice(undefined)} />}
    </Screen>
  )
}
