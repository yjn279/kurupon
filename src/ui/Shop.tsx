import { useRef, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import { ApiError, buyCoins, claimCoins, COIN_YEN, MONTHLY_LIMIT_YEN, signInWithApple } from '@/lib'
import { AppleButton } from './AppleButton'
import { Button, Phrases, Sheet, words } from './Controls'
import { yen } from './format'
import { LegalLinks } from './LegalPage'
import { relist } from './listing'
import { messages } from './messages'
import { useSession } from './session'

/** 購入、交換、作成で同じ引き継ぎの案内を使う */
export function SignIn({
  close,
  onSignedIn,
  children,
}: {
  close: () => void
  onSignedIn: () => void
  /** 何の前に要るのか */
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
        // 別の利用者に替わると、ブロックで見える機械が変わる
        relist()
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
    <Sheet title={left ? '引き継げない品があります' : '一度だけ、本登録'} close={signed.current ? enter : close} busy={busy}>
      {left ? (
        <Phrases
          parts={[
            '回したことのある',
            'Appleアカウントへ',
            '移せる無料の品は、',
            'そのアカウントが',
            '無料で回していない日の、',
            '1日1個までです。',
            'この端末の',
            `${left}個は`,
            '引き継げませんでした。',
          ]}
        />
      ) : (
        <>
          {children}
          <View>
            <Phrases parts={['Appleで', 'サインインすると、']} />
            <Phrases parts={['集めた品も', 'いっしょに', 'お引っ越し。']} />
          </View>
          <Text style={words.note}>
            回したことのあるAppleアカウントへ移せる無料の品は、そのアカウントが無料で回していない日の、1日1個までです。
          </Text>
          <LegalLinks note="次の2つに同意して続けます。" ids={['terms', 'privacy']} />
        </>
      )}
      {error && (
        <Text accessibilityRole="alert" style={words.body}>
          {messages[error.code]}
        </Text>
      )}
      {signed.current ? (
        <Button primary label="続ける" disabled={busy} onPress={enter} />
      ) : (
        <AppleButton disabled={busy} onPress={enter} />
      )}
    </Sheet>
  )
}

export function Shop({ close }: { close: () => void }) {
  const { me, refreshMe, unclaimed, setUnclaimed } = useSession()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [verify, setVerify] = useState(false)
  /** 買うか受け取るかして、残高を取り直す */
  async function run(take?: () => Promise<void>, done = '') {
    if (busy) return
    setBusy(true)
    setNotice('')
    let got = false
    if (take) {
      try {
        await take()
        setUnclaimed(false)
        got = true
        setNotice(done)
      } catch (e) {
        const { code } = e as ApiError
        if (code === 'purchase_unconfirmed') setUnclaimed(true)
        else setNotice(messages[code])
        if (code === 'purchase_invalid') setUnclaimed(false)
      }
    }
    try {
      await refreshMe()
      setVerify(false)
      if (got) close()
    } catch (e) {
      setVerify(true)
      if (!take) setNotice(messages[(e as ApiError).code])
    } finally {
      setBusy(false)
    }
  }
  if (me.anonymous) return <SignIn close={close} onSignedIn={() => setNotice('')} />
  const full = me.coinYenLeft < COIN_YEN
  const paid = unclaimed && (busy ? 'お支払いを確かめています…' : messages.purchase_unconfirmed)
  const say = notice || paid
  return (
    <Sheet title="コインを買う" close={close} busy={busy}>
      <Text style={words.body}>手持ち　{me.coins}枚</Text>
      <View>
        <Text style={words.note}>
          1枚{yen(COIN_YEN)}。期限はありません。{'\n'}
          {full ? messages.monthly_limit : `1か月${yen(MONTHLY_LIMIT_YEN)}まで。`}
        </Text>
        {!full && <Phrases note parts={[`今月はあと${yen(me.coinYenLeft)}分、`, '買えます。']} />}
      </View>
      {say && (
        <Text style={words.body} accessibilityRole="alert">
          {say}
        </Text>
      )}
      {unclaimed ? (
        <Button primary label="コインを受け取る" onPress={() => run(claimCoins, 'コインが入りました。')} disabled={busy} />
      ) : verify ? (
        <Button primary label="残高を確かめる" onPress={() => run()} disabled={busy} />
      ) : (
        ([1, 10] as const).map((count) => (
          <Button
            key={count}
            primary
            disabled={busy || me.coinYenLeft < count * COIN_YEN}
            label={count + '枚　' + yen(count * COIN_YEN)}
            onPress={() => run(() => buyCoins(count), `コインが${count}枚、入りました。`)}
          />
        ))
      )}
      <LegalLinks note="上限の数え方は、利用規約へ。" ids={['terms', 'commerce']} />
    </Sheet>
  )
}
