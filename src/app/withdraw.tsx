import { useNavigation } from 'expo-router'
import { CommonActions, type NavigationProp } from 'expo-router/react-navigation'
import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { type ApiError, deleteAccount, getMe, listCapsules, listMachines, listTrades } from '@/lib'
import { takeArrival } from '@/ui/arrival'
import { Button, Screen, Sheet, words } from '@/ui/Controls'
import { lost, published, retained } from '@/ui/legal'
import { reading } from '@/ui/LegalPage'
import { useLoaded } from '@/ui/loaded'
import { useSession } from '@/ui/session'
import { color, size, space } from '@/ui/theme'
import { Trouble } from '@/ui/Trouble'

async function belongings() {
  const [me, machines, capsules, trades] = await Promise.all([getMe(), listMachines(), listCapsules(), listTrades()])
  const mine = machines.filter((machine) => machine.mine)
  const live = mine.filter(({ status }) => status === 'live')
  const counts: [label: string, count: number, unit: string][] = [
    ['コイン', me.coins, '枚'],
    ['たなの品', machines.flatMap(({ items }) => items).reduce((sum, { owned }) => sum + owned, 0), '個'],
    ['未開封のカプセル', capsules.length, '個'],
    ['未申請の収益', me.payableYen, '円'],
    ['あなたの機械', live.length, '台'],
    ['並んでいないセット', mine.filter(({ status }) => status !== 'live' && status !== 'closed').length, 'つ'],
    ['交換の募集', trades.filter((trade) => trade.mine && !trade.done).length, '件'],
  ]
  return {
    anonymous: me.anonymous,
    rows: counts
      .filter(([, count]) => count > 0)
      .map(([label, count, unit]) => ({ label, amount: count.toLocaleString('ja-JP') + unit })),
  }
}

/** deleted は、退会は済んだが、新しい利用者を読めていない */
type Step = 'review' | 'confirm' | 'unknown' | 'deleted'

export default function Withdraw() {
  const { data, load, trouble } = useLoaded(belongings)
  const { refreshMe, tell } = useSession()
  const { bottom } = useSafeAreaInsets()
  const navigation = useNavigation<NavigationProp<{ '(tabs)': undefined }>>()
  const [step, setStep] = useState<Step>('review')
  const [busy, setBusy] = useState(false)

  async function restart() {
    try {
      await refreshMe()
    } catch {
      setStep('deleted')
      return
    }
    takeArrival()
    tell('退会しました。')
    // 前の人の棚や作りかけの画面も、履歴ごと閉じる
    navigation.dispatch(CommonActions.reset({ ...navigation.getState(), index: 0, routes: [{ name: '(tabs)' }] }))
  }

  async function withdraw() {
    setBusy(true)
    try {
      await deleteAccount()
      await restart()
    } catch (error) {
      if ((error as ApiError).code === 'sign_in_cancelled') {
        setStep('review')
        tell('退会を取りやめました。')
      } else {
        // 送り直すと、済んでいればそのまま終わり、済んでいなければ退会する
        setStep('unknown')
      }
    } finally {
      setBusy(false)
    }
  }

  if (step === 'deleted') {
    return (
      <View style={styles.result}>
        <Text accessibilityRole="alert" style={words.body}>
          退会しました。{'\n'}最初の画面は、まだ読み込めていません。
        </Text>
        <Button primary label="最初の画面へ" onPress={restart} />
      </View>
    )
  }

  return (
    <Screen reading title="退会">
      {step === 'unknown' ? (
        <View style={styles.result}>
          <Text accessibilityRole="alert" style={words.body}>
            退会が済んだか、まだ分かりません。{'\n'}つながったら、確かめられます。
          </Text>
          <Button
            primary
            erase
            label={busy ? '確かめています…' : 'もう一度、退会する'}
            disabled={busy}
            onPress={withdraw}
          />
        </View>
      ) : trouble ? (
        <Trouble error={trouble} onRetry={load} />
      ) : data ? (
        <>
          <ScrollView contentContainerStyle={reading.page}>
            <View style={reading.section}>
              <Text accessibilityRole="header" style={reading.heading}>
                退会すると失うもの
              </Text>
              {data.rows.map(({ label, amount }) => (
                <View key={label} accessible accessibilityLabel={label + '、' + amount} style={styles.row}>
                  <Text style={styles.label}>{label}</Text>
                  <Text style={styles.value}>{amount}</Text>
                </View>
              ))}
              <Text style={reading.text}>{lost}</Text>
            </View>
            <View style={reading.section}>
              <Text accessibilityRole="header" style={reading.heading}>
                退会後に残るもの
              </Text>
              <Text style={reading.text}>{published}</Text>
              <Text style={reading.text}>{retained}</Text>
            </View>
          </ScrollView>
          <View style={[styles.action, { paddingBottom: Math.max(space.small, bottom) }]}>
            <Button label="退会の確認へ" onPress={() => setStep('confirm')} />
          </View>
          {step === 'confirm' && (
            <Sheet title="退会しますか？" close={() => setStep('review')} busy={busy}>
              {data.rows.length > 0 && (
                <View accessible style={styles.lost}>
                  {data.rows.map(({ label, amount }, i) => (
                    <Text key={label} style={words.body}>
                      {label + amount + (i < data.rows.length - 1 ? '、' : 'は')}
                    </Text>
                  ))}
                  <Text style={words.body}>戻りません。</Text>
                </View>
              )}
              <Text style={words.body}>退会は、取り消せません。</Text>
              {!data.anonymous && <Text style={words.note}>Appleで本人確認をします。</Text>}
              <Button primary erase label={busy ? '退会の手続き中…' : '退会する'} disabled={busy} onPress={withdraw} />
            </Sheet>
          )}
        </>
      ) : (
        <Text style={[words.note, styles.waiting]}>持ち物を調べています…</Text>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  result: { flex: 1, justifyContent: 'center', padding: space.side, gap: space.large },
  waiting: { padding: space.large },
  /** 品ごとに折り返す */
  lost: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  action: {
    paddingHorizontal: space.side,
    paddingTop: space.small,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.small,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: color.line,
  },
  label: { color: color.ink, fontSize: size.machine, fontWeight: '600' },
  value: { color: color.ink, fontSize: size.body, fontWeight: '800', fontVariant: ['tabular-nums'] },
})
