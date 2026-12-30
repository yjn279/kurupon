import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import { ApiError, removeItem, saveSet, submitSet, WORDS_MAX, type Item, type Machine, type SetDraft } from '@/lib'
import { BLANK } from '@/recipe/blank'
import MakeStage from '@/scenes/MakeStage'
import { Button, Screen, Sheet, Waiting, words } from '@/ui/Controls'
import { percent, toScene } from '@/ui/items'
import { useLoaded } from '@/ui/loaded'
import { messages } from '@/ui/messages'
import { drawWords } from '@/ui/samples'
import { canEdit, countOf, standing } from '@/ui/sets'
import { useOnce } from '@/ui/settle'
import { color, size, space } from '@/ui/theme'
import { Trouble } from '@/ui/Trouble'
import { dismiss, isOpen, loadWorkshop, makesLeft, order, useWorkshop, type Job } from '@/ui/workshop'
import { Writer } from '@/ui/Writer'

/** 品名とセットの名前の長さ */
const NAME_MAX = 20
/** 言葉を AI に送ることへの同意。1度だけ聞く */
const AGREED = 'words-to-ai'
const consent = {
  title: 'AIに渡します',
  body: '書いた言葉は、Anthropic 社の AI に送られて、品の形と名前になります。',
  note: '送るのは、言葉だけです。\n名前や住所は、\n書かないでください。',
  action: '同意して、つくる',
  back: 'やめておく',
}

/** できなかったときの、大きい言葉と添える言葉 */
const failures: Partial<Record<ApiError['code'], [title: string, note: string]>> = {
  words_refused: ['のみこめませんでした', messages.words_refused],
  make_failed: ['形になりませんでした', messages.make_failed],
  make_limit: ['おなかが、いっぱいです', messages.make_limit],
  network: ['品は、できていませんでした', '電波が、途中で切れました。'],
}

/** 書いている物。words は言葉、name は品名、dress は機械の名前 */
type Writing = { kind: 'words'; itemId?: string } | { kind: 'name'; itemId: string } | { kind: 'dress' }

/** 自分の機械。言葉から品を作り、並べて、審査に出す */
export default function SetScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { machines, jobs: all } = useWorkshop()
  const [height, setHeight] = useState(0)
  /** 手に取っている品か、カプセルの番号 */
  const [held, setHeld] = useState<string>()
  /** いま言葉を渡したカプセル */
  const [fresh, setFresh] = useState<string>()
  /** 品が出てきたカプセル */
  const [born, setBorn] = useState<string>()
  const [writing, setWriting] = useState<Writing>()
  const [text, setText] = useState('')
  /** 書きかけの言葉。書くのをやめても残す */
  const [draft, setDraft] = useState('')
  /** 直している途中の、機械の名前と色 */
  const [dress, setDress] = useState<{ name: string; color: string }>()
  const [sheet, setSheet] = useState<'more' | 'remove' | 'submit'>()
  const [busy, setBusy] = useState(false)
  const { load, scene, trouble, notice, setNotice } = useLoaded(loadWorkshop)

  const machine = machines?.find((one) => one.id === id)
  const jobs = all.filter((job) => job.machineId === id)
  const started = !!machine && (machine.items.length > 0 || jobs.length > 0)
  const editable = !!machine && canEdit(machine)
  // 最初の1品は、開いたらすぐに書ける
  useEffect(() => {
    if (machine && editable && !started) write({ kind: 'words' })
  }, [!machine])

  const submission = useOnce(
    () => submitSet(id).then(() => true),
    async () => (await loadWorkshop()).some((one) => one.id === id && !canEdit(one)) || undefined,
  )

  if (trouble && !(machines && notice))
    return (
      <Frame>
        <Trouble error={trouble} onRetry={load} />
      </Frame>
    )
  if (!machines)
    return (
      <Frame>
        <Waiting />
      </Frame>
    )
  if (!machine)
    return (
      <Frame>
        <Trouble error={new ApiError('machine_unavailable')} onRetry={load} />
      </Frame>
    )

  const left = makesLeft(machine, all)
  const { standard, secret } = countOf(machine)
  const { title, lead, ready } = standing(machine, jobs)
  const job = jobs.find((one) => one.id === held)
  const item = machine.items.find((one) => one.id === (job ? job.made : held))
  /** 品はできたが、まだカプセルの中 */
  const hatching = job?.state === 'made' && born !== job.id
  // まだカプセルの中の品は、機械の窓にも出さない
  const sample = machine.items.find(({ id }) => !jobs.some(({ made }) => made === id))?.recipe ?? BLANK
  const ripe = jobs.find((one) => one.state === 'made' && one.id !== held)

  function write(next: Writing, words = '') {
    setWriting(next)
    if (next.kind !== 'words' || next.itemId) setText(words)
    else if (words) setDraft(words)
  }
  function send(said: string, itemId?: string) {
    localStorage.setItem(AGREED, 'yes')
    if (job && !isOpen(job)) dismiss(job.id)
    const next = order(id, said, itemId)
    setFresh(next)
    setHeld(next)
    setWriting(undefined)
    if (!itemId) setDraft('')
  }
  function putBack() {
    if (job?.state === 'made') dismiss(job.id)
    setHeld(undefined)
  }
  /** 並びの全部を保存して、サーバーの答えを見せる。保存できたら true を返す */
  async function save(change: (now: SetDraft) => SetDraft) {
    setBusy(true)
    setNotice(undefined)
    const items = machine!.items.map(({ id, name, secret }) => ({ id, name: name!, secret }))
    const saved = await saveSet(id, change({ name: machine!.name, color: machine!.color, items })).then(
      () => true,
      setNotice,
    )
    await loadWorkshop().catch(setNotice)
    setBusy(false)
    return saved
  }
  const revise = (target: Item, next: { name?: string; secret?: boolean }) =>
    save((now) => ({ ...now, items: now.items.map((one) => (one.id === target.id ? { ...one, ...next } : one)) }))
  async function remove(target: Item) {
    setBusy(true)
    await removeItem(target.id).catch(setNotice)
    await loadWorkshop().catch(setNotice)
    setBusy(false)
    setSheet(undefined)
    putBack()
  }

  const again = (words: string, itemId?: string) => write({ kind: 'words', itemId }, words)
  const more = left > 0 && <Button label="つぎの言葉を書く" onPress={() => write({ kind: 'words' })} />

  return (
    <Screen
      title={machine.name}
      onBack={dress ? () => setDress(undefined) : held ? putBack : undefined}
      tools={editable && <Left count={left} />}
    >
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {height > 0 && (
          <MakeStage
            {...scene}
            height={height}
            color={dress?.color ?? machine.color}
            sample={sample}
            painting={!!dress}
            hand={
              held && (job || item)
                ? {
                    id: held,
                    // 書いている間にできた品は、書き終わってから見せる
                    item: item && !(hatching && writing) ? toScene(item, item.words ? `「${item.words}」` : '') : null,
                    secret: !!item?.secret,
                    onBorn: async () => setBorn(held),
                    capsule: job && {
                      color: machine.color,
                      words: job.words,
                      fresh: held === fresh,
                      state: job.state,
                      at: job.before?.at,
                      failure: job.failure && explain(job.failure),
                    },
                  }
                : undefined
            }
            title={title}
            lead={lead}
            note={(machine.status === 'returned' && machine.note) || undefined}
            odds={odds(machine)}
            seats={seatsOf(machine, jobs)}
            vacant={
              editable
                ? Math.max(left > 0 ? 1 : 0, 4 - standard - jobs.filter((one) => !one.itemId && !one.made).length)
                : 0
            }
            editable={editable}
            onPaint={async (color) => setDress((now) => now && { ...now, color })}
            onDress={async () => setDress({ name: machine.name, color: machine.color })}
            onPick={async (seat) => setHeld(seat)}
            onAdd={left > 0 ? async () => write({ kind: 'words' }) : undefined}
          />
        )}
      </View>

      <View style={styles.foot}>
        {notice && (
          <Text style={words.note} accessibilityRole="alert">
            {messages[notice.code]}
          </Text>
        )}
        {dress ? (
          <>
            <Button label={`${dress.name}　なおす`} onPress={() => write({ kind: 'dress' }, dress.name)} />
            <Button
              primary
              label="これにする"
              disabled={busy}
              onPress={() => save((now) => ({ ...now, ...dress })).then((saved) => saved && setDress(undefined))}
            />
          </>
        ) : job && (isOpen(job) || hatching) ? (
          <>
            {left > 0 && <Button primary label="つぎの言葉を書く" onPress={() => write({ kind: 'words' })} />}
            <View style={styles.row}>
              {ripe ? (
                <Button label="できた品を見る" onPress={() => setHeld(ripe.id)} />
              ) : (
                <Button label="ならびを見る" onPress={() => setHeld(undefined)} />
              )}
              {job.state === 'waiting' && (
                <Button
                  label="やめる"
                  onPress={() => {
                    dismiss(job.id)
                    setHeld(undefined)
                  }}
                />
              )}
            </View>
          </>
        ) : job?.state === 'failed' ? (
          <>
            {left > 0 &&
              (job.failure === 'words_refused' ? (
                <Button primary label="言葉をなおす" onPress={() => again(job.words, job.itemId)} />
              ) : (
                <Button primary label="もう一度つくる" onPress={() => send(job.words, job.itemId)} />
              ))}
            <View style={styles.row}>
              {left > 0 && job.failure !== 'words_refused' && (
                <Button label="言葉をなおす" onPress={() => again(job.words, job.itemId)} />
              )}
              <Button
                label="やめる"
                onPress={() => {
                  dismiss(job.id)
                  setHeld(undefined)
                }}
              />
            </View>
          </>
        ) : item ? (
          <>
            {editable && (
              <View style={styles.row}>
                {left > 0 && <Button label="言葉をなおす" onPress={() => again(item.words!, item.id)} />}
                <Button label="名前" onPress={() => write({ kind: 'name', itemId: item.id }, item.name!)} />
                <Button label="その他" onPress={() => setSheet('more')} />
              </View>
            )}
            <Button primary label={job ? '機械に入れる' : '機械にもどす'} onPress={putBack} />
          </>
        ) : editable ? (
          <>
            {left < 1 && <Text style={words.note}>{messages.make_limit}</Text>}
            {standard < 4 ? (
              left > 0 && <Button primary label="つぎの品をつくる" onPress={() => write({ kind: 'words' })} />
            ) : (
              <>
                {more}
                <Button primary label="審査に出す" disabled={!ready} onPress={() => setSheet('submit')} />
              </>
            )}
          </>
        ) : (
          machine.status === 'live' && (
            <Button
              primary
              label="この機械をまわす"
              onPress={() => router.push({ pathname: '/machine/[id]', params: { id } })}
            />
          )
        )}
      </View>

      {writing?.kind === 'words' && (
        <Writer
          title={writing.itemId ? 'どう、つくりなおす？' : 'なにを、つくる？'}
          value={writing.itemId ? text : draft}
          onChange={writing.itemId ? setText : setDraft}
          max={WORDS_MAX}
          placeholder="正座するタコ"
          note={writing.itemId ? 'いまの品と、入れ替わります。' : undefined}
          action={writing.itemId ? 'つくりなおす' : 'つくる'}
          tools={<Left count={left} />}
          confirm={localStorage.getItem(AGREED) ? undefined : consent}
          onDone={(said) => send(said, writing.itemId)}
          onClose={() => setWriting(undefined)}
        >
          {!writing.itemId && (
            <View style={styles.row}>
              <Image source={require('@/ui/images/roll.png')} style={styles.roll} />
              <Button label="言葉をまわす" onPress={() => setDraft(drawWords(draft))} />
            </View>
          )}
        </Writer>
      )}
      {writing && writing.kind !== 'words' && (
        <Writer
          title={writing.kind === 'name' ? 'なんて、よぶ？' : '機械の名前は？'}
          value={text}
          onChange={setText}
          max={NAME_MAX}
          action="これにする"
          onDone={(name) => {
            setWriting(undefined)
            if (writing.kind === 'dress') setDress((now) => now && { ...now, name })
            else
              void revise(
                machine.items.find((one) => one.id === writing.itemId)!,
                { name },
              )
          }}
          onClose={() => setWriting(undefined)}
        />
      )}

      {(sheet === 'more' || sheet === 'remove') && item && (
        <Sheet title={sheet === 'more' ? item.name! : 'はずしますか？'} busy={busy} close={() => setSheet(undefined)}>
          {sheet === 'more' ? (
            <>
              <Button
                label={item.secret ? '定番にもどす' : 'シークレットにする（3%）'}
                disabled={busy}
                onPress={() => revise(item, { secret: !item.secret }).then(() => setSheet(undefined))}
              />
              {!item.secret && item !== machine.items[0] && (
                <Button
                  label="いちばん前にして、窓にかざる"
                  disabled={busy}
                  onPress={() =>
                    save((now) => ({
                      ...now,
                      items: [...now.items].sort((a, b) => Number(b.id === item.id) - Number(a.id === item.id)),
                    })).then(() => setSheet(undefined))
                  }
                />
              )}
              <Button label="機械からはずす" disabled={busy} onPress={() => setSheet('remove')} />
            </>
          ) : (
            <>
              <Text style={words.body}>この品は、もどせません。{'\n'}つくった1回も、もどりません。</Text>
              <Button primary label="はずす" disabled={busy} onPress={() => remove(item)} />
            </>
          )}
        </Sheet>
      )}
      {sheet === 'submit' && (
        <Sheet title="これで、いい？" busy={submission.busy} close={() => setSheet(undefined)}>
          <Text style={words.body}>
            定番{standard}種{secret > 0 && `と、シークレット${secret}種`}。{'\n'}運営が中を見て、よければ並びます。
          </Text>
          <Text style={words.note}>
            {submission.unsure
              ? '電波が切れました。\n出せたかどうか、まだ分かりません。'
              : submission.error
                ? submission.error.code === 'invalid_set'
                  ? 'まだ中で動いている品があるようです。\n5分ほどおいて、もう一度どうぞ。'
                  : messages[submission.error.code] + '\nまだ、出していません。'
                : '待つあいだは、直せません。'}
          </Text>
          <Button
            primary
            label={submission.unsure ? '確かめる' : '審査に出す'}
            disabled={submission.busy}
            onPress={async () => {
              if (!(await submission.run())) return
              setSheet(undefined)
              void load()
            }}
          />
        </Sheet>
      )}
    </Screen>
  )
}

const Frame = ({ children }: { children?: React.ReactNode }) => <Screen title="">{children}</Screen>

/** 言葉から作れる残りの回数 */
const Left = ({ count }: { count: number }) => (
  <Text style={styles.left} accessibilityLabel={`あと${count}回つくれます`}>
    あと<Text style={styles.count}>{count}</Text>回
  </Text>
)

function explain(code: ApiError['code']) {
  const [title, note] = failures[code] ?? ['できませんでした', messages[code]]
  return { title, note }
}

/** 定番とシークレットの、いまの割合 */
function odds({ items }: Machine) {
  const line = (secret: boolean, name: string) => {
    const some = items.filter((item) => item.secret === secret)
    return some.length ? [`${name}${some.length}種　${some.length > 1 ? '各 ' : ''}${percent(some[0].rate)}`] : []
  }
  return [...line(false, '定番'), ...line(true, 'シークレット')].join('　　') || 'まだ、からっぽです'
}

/** 機械の中の席。作り直している品の席には、カプセルが着く */
function seatsOf(machine: Machine, jobs: Job[]) {
  const capsule = ({ id, state }: Job) => ({
    id,
    label: { waiting: '順番待ち', making: 'もぐもぐ中', unsure: '電波待ち', made: 'できました', failed: 'できません' }[
      state
    ],
    sub: '',
    capsule: { lively: state === 'making' || state === 'made', ready: state === 'made' },
  })
  return [
    ...machine.items.map((item) => {
      const job = jobs.find(({ itemId, made }) => itemId === item.id || made === item.id)
      return job
        ? capsule(job)
        : { id: item.id, label: item.name!, sub: item.secret ? 'シークレット' : '', item: toScene(item) }
    }),
    ...jobs.filter(({ itemId, made }) => !itemId && !made).map(capsule),
  ]
}

const styles = StyleSheet.create({
  foot: { paddingHorizontal: space.side, paddingTop: space.small, gap: space.small },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: space.small,
  },
  roll: { width: 24, height: 24, tintColor: color.press },
  left: { color: color.ink, fontSize: size.note, fontWeight: '700' },
  count: { fontSize: size.brand, fontWeight: '800', fontVariant: ['tabular-nums'] },
})
