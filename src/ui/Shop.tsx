import { useRef, useState, type ReactNode } from 'react'
import { Text } from 'react-native'
import { ApiError, buyCoins, COIN_YEN, MONTHLY_LIMIT_YEN, signInWithApple } from '@/lib'
import { Button, Sheet, words } from './Controls'
import { messages } from './messages'
import { useSession } from './session'

const yen = (value: number) => value.toLocaleString('ja-JP') + '円'

/** 購入、交換、作成で同じ引き継ぎの案内を使う */
export function SignIn({
  close,
  onSignedIn,
  children,
}: {
  close: () => void
  onSignedIn: () => void
  children?: ReactNode
}) {
  const { refreshMe } = useSession()
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(0)
  const [error, setError] = useState<ApiError>()
  const signed = useRef(false)
  async function enter() {
    setBusy(true)
    setError(undefined)
    try {
      if (!signed.current) {
        const { leftBehind } = await signInWithApple()
        signed.current = true
        setLeft(leftBehind)
        if (leftBehind) return
      }
      await refreshMe()
      onSignedIn()
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet title={left ? '無料が重なりました' : '一度だけ、本登録'} close={signed.current ? enter : close} busy={busy}>
      {left ? (
        <Text style={words.body}>同じ日の無料が重なったので、この端末の{left}個は引き継げませんでした。</Text>
      ) : (
        <>
          {children}
          <Text style={words.body}>Appleでサインインすると、{'\n'}集めた品もいっしょにお引っ越し。</Text>
          <Text style={words.note}>同じ日に両方で無料を使ったら、{'\n'}登録先の分だけが残ります。</Text>
        </>
      )}
      {error && (
        <Text accessibilityRole="alert" style={words.body}>
          {messages[error.code]}
        </Text>
      )}
      <Button primary label={signed.current ? '続ける' : 'Appleでサインイン'} disabled={busy} onPress={enter} />
    </Sheet>
  )
}

export function Shop({ close }: { close: () => void }) {
  const { me, refreshMe } = useSession()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [verify, setVerify] = useState(false)
  async function purchase(count?: 1 | 10) {
    if (busy) return
    setBusy(true)
    if (count) {
      try {
        await buyCoins(count)
        setNotice(`コインが${count}枚、入りました。`)
      } catch (e) {
        setNotice(messages[(e as ApiError).code])
      }
    }
    try {
      await refreshMe()
      setVerify(false)
    } catch (e) {
      setVerify(true)
      setNotice(messages[(e as ApiError).code])
    } finally {
      setBusy(false)
    }
  }
  const info = (
    <Text style={words.note}>
      1枚{yen(COIN_YEN)}。期限はありません。{'\n'}月に{yen(MONTHLY_LIMIT_YEN)}まで買えます。
    </Text>
  )
  if (me.anonymous)
    return (
      <SignIn close={close} onSignedIn={() => setNotice('')}>
        <Text style={words.body}>コインを買う前に</Text>
        {info}
      </SignIn>
    )
  return (
    <Sheet title="コインを買う" close={close} busy={busy}>
      <Text style={words.body}>手持ち　{me.coins}枚</Text>
      {info}
      <Text style={words.body}>今月はあと{yen(me.coinYenLeft)}まで</Text>
      {(notice || me.coinYenLeft < COIN_YEN) && (
        <Text style={words.body} accessibilityRole="alert">
          {notice || messages.monthly_limit}
        </Text>
      )}
      {verify ? (
        <Button label="残高を確かめる" onPress={() => purchase()} disabled={busy} />
      ) : (
        ([1, 10] as const).map((count) => (
          <Button
            key={count}
            primary
            disabled={busy || me.coinYenLeft < count * COIN_YEN}
            label={count + '枚　' + yen(count * COIN_YEN)}
            onPress={() => purchase(count)}
          />
        ))
      )}
    </Sheet>
  )
}
