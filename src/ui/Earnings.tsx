import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { type ApiError, CREATOR_YEN, getMe, PAYOUT_MIN_YEN, requestPayout } from '@/lib'
import { Button, words } from './Controls'
import { yen } from './format'
import { messages } from './messages'
import { useOnce } from './reply'
import { useSession } from './session'
import { color, size } from './theme'
import { Field, Page } from './Writer'

/** 作った機械の収益と、支払いの申請 */
export function Earnings({ close }: { close: () => void }) {
  const { me, refreshMe, tell } = useSession()
  /** 申請できた額 */
  const [asked, setAsked] = useState<number>()
  const { payableYen, earnedYen } = me
  /** 申請できた額を返す。before は、それまでに申請した額 */
  const request = useOnce(
    'payout',
    async (id, { email, before }: { email: string; before: number; amount: number }) => {
      await requestPayout(id, email)
      const now = await getMe()
      return now.earnedYen - now.payableYen - before
    },
  )
  const [email, setEmail] = useState(request.kept?.email ?? '')
  const [error, setError] = useState<ApiError>()
  /** この画面が開いているか */
  const here = useRef(false)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  useEffect(() => {
    refreshMe().catch(setError)
  }, [refreshMe])
  const pending = request.kept
  const open = !pending && asked === undefined && payableYen >= PAYOUT_MIN_YEN
  const note = request.unsure
    ? (request.error ? messages[request.error.code] : '返事が、届いていません。') +
      '\n申請できたかどうか、まだ分かりません。' +
      (request.busy ? '\nつながったら、確かめます。' : '\nもう一度おしても、1回だけです。')
    : request.error
      ? messages[request.error.code] + '\nまだ、申請していません。'
      : error
        ? messages[error.code]
        : undefined
  return (
    <Page
      onClose={close}
      foot={
        asked !== undefined ? (
          <Button primary label="閉じる" onPress={close} />
        ) : open || pending ? (
          <>
            {open && <Text style={words.note}>振込先は、このメールでうかがいます。</Text>}
            <Button
              primary
              label={pending ? '確かめる' : `${yen(payableYen)}を申請する`}
              busy={request.busy}
              disabled={!/^\S+@\S+$/.test(email.trim())}
              onPress={async () => {
                const sum = await request.run({
                  email: email.trim(),
                  before: earnedYen - payableYen,
                  amount: payableYen,
                })
                if (!here.current)
                  tell(sum ? `${yen(sum)}を申請しました。` : '申請できたかは、\n「収益」で分かります。')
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
        {pending ? '申請の途中です' : asked === undefined ? 'まだ申請していない収益' : '申請しました'}
      </Text>
      <Text style={styles.sum}>{yen(asked ?? pending?.amount ?? payableYen)}</Text>
      {note && (
        <Text style={words.note} accessibilityLiveRegion="polite">
          {note}
        </Text>
      )}
      {!pending &&
        (asked === undefined ? (
          <Text style={words.note}>
            {earnedYen > payableYen && `申請した額　${yen(earnedYen - payableYen)}\n申請の翌月末までに振り込みます\n\n`}
            コインで1回まわされると、{CREATOR_YEN}円。{'\n'}
            無料の回転では、入りません。{'\n'}運営が購入と返金の記録を見てから、{'\n'}
            手数料なしで、手作業で振り込みます。
            {open && earnedYen === payableYen && '\n申請の翌月末までに振り込みます。'}
          </Text>
        ) : (
          <Text style={words.body}>運営からのメールを、お待ちください。{'\n'}翌月末までに、振り込みます。</Text>
        ))}
      {open && (
        <View>
          <Field
            multiline={false}
            accessibilityLabel="連絡先のメール"
            placeholder="連絡先のメール"
            value={email}
            onChangeText={setEmail}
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
