import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { type ApiError, CREATOR_YEN, getMe, newId, PAYOUT_MIN_YEN, requestPayout } from '@/lib'
import { Button, words } from './Controls'
import { yen } from './format'
import { messages } from './messages'
import { useSession } from './session'
import { useOnce } from './settle'
import { color, size } from './theme'
import { Field, Page } from './Writer'

/** 作った機械の収益と、支払いの申請 */
export function Earnings({ close }: { close: () => void }) {
  const { me, refreshMe, tell } = useSession()
  const [email, setEmail] = useState('')
  /** 申請できた額 */
  const [asked, setAsked] = useState<number>()
  const { payableYen, earnedYen } = me
  /** 申請の合計の、開いた時からの増え方。まわされて収益が増えても変わらない */
  const find = async () => {
    const now = await getMe()
    return now.earnedYen - now.payableYen - (earnedYen - payableYen) || undefined
  }
  const request = useOnce(() => requestPayout(newId(), email.trim()).then(find), find)
  const [error, setError] = useState<ApiError>()
  /** この画面が開いているか */
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  // 前に開いたときの申請が、返事の届かないまま済んでいることがある
  useEffect(() => {
    refreshMe().catch(setError)
  }, [refreshMe])
  const enough = payableYen >= PAYOUT_MIN_YEN
  const note = request.unsure
    ? '電波が切れました。\n申請できたかどうか、まだ分かりません。'
    : request.error
      ? messages[request.error.code] + (request.undone ? '\nまだ、申請していません。' : '')
      : error
        ? messages[error.code]
        : '振込先は、このメールでうかがいます。\n申請の翌月末までに振り込みます。'
  return (
    <Page
      onClose={close}
      foot={
        asked !== undefined ? (
          <Button primary label="閉じる" onPress={close} />
        ) : enough ? (
          <>
            <Text style={words.note} accessibilityLiveRegion="polite">
              {note}
            </Text>
            <Button
              primary
              label={request.unsure ? '確かめる' : `${yen(payableYen)}を申請する`}
              disabled={request.busy || !/^\S+@\S+$/.test(email.trim())}
              onPress={async () => {
                const sum = await request.run()
                if (!here.current)
                  tell(sum ? `${yen(sum)}を申請しました。` : '申請できたかは、\n「収益」の額で分かります。')
                if (sum === undefined) return
                setAsked(sum)
                await refreshMe().catch(setError)
              }}
            />
          </>
        ) : (
          <Text style={words.body}>
            申請できるのは、{yen(PAYOUT_MIN_YEN)}から。{'\n'}あと
            {yen(PAYOUT_MIN_YEN - payableYen)}です。
          </Text>
        )
      }
    >
      <Text style={styles.title} accessibilityRole="header">
        {asked === undefined ? 'まだ申請していない収益' : '申請しました'}
      </Text>
      <Text style={styles.sum}>{yen(asked ?? payableYen)}</Text>
      {asked === undefined ? (
        <Text style={words.note}>
          {earnedYen > payableYen && `申請した額　${yen(earnedYen - payableYen)}\n申請の翌月末までに振り込みます\n\n`}
          コインで1回まわされると、{CREATOR_YEN}円。{'\n'}
          無料の回転では、入りません。{'\n'}運営が購入と返金の記録を見てから、{'\n'}手数料なしで、手作業で振り込みます。
        </Text>
      ) : (
        <Text style={words.body}>運営からのメールを、お待ちください。{'\n'}翌月末までに、振り込みます。</Text>
      )}
      {enough && asked === undefined && (
        <View>
          <Field
            multiline={false}
            accessibilityLabel="連絡先のメール"
            placeholder="連絡先のメール"
            value={email}
            onChangeText={setEmail}
            editable={!request.busy && !request.unsure}
            keyboardType="email-address"
            textContentType="emailAddress"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.email}
          />
        </View>
      )}
    </Page>
  )
}

const styles = StyleSheet.create({
  title: { ...words.body, fontWeight: '800' },
  sum: {
    ...words.body,
    fontSize: 44,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  email: { color: color.ink, fontSize: size.body },
})
