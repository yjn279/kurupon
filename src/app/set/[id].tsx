import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import { ApiError, removeItem, saveSet, submitSet, SET_MAKES, WORDS_MAX, type Item, type Look, type Machine, type SetDraft } from '@/lib'
import { BLANK } from '@/recipe/blank'
import MakeStage from '@/scenes/MakeStage'
import { Button, More, Name, Screen, words } from '@/ui/Controls'
import { Confirm, Sheet } from '@/ui/Sheet'
import { percent } from '@/ui/format'
import { toScene } from '@/ui/items'
import { useLoaded } from '@/ui/loaded'
import { messages } from '@/ui/messages'
import { drawWords } from '@/ui/samples'
import { buzz } from '@/ui/scene'
import { canEdit, countOf, NAME_MAX, STANDARD, standing } from '@/ui/sets'
import { color, size, space } from '@/ui/theme'
import { Tilted } from '@/ui/tilt'
import { Trouble } from '@/ui/Trouble'
import {
  agree,
  agreed,
  dismiss,
  isOpen,
  loadWorkshop,
  makesLeft,
  order,
  orderSet,
  retry,
  useWorkshop,
  type Job,
} from '@/ui/workshop'
import { Choice, Writer } from '@/ui/Writer'

/** テーマや言葉、機械の名前、直す品、添えた写真を AI に送る前に、1度だけ聞く */
const consent = {
  title: 'AIに渡します',
  body: '書いたテーマや言葉と、機械の名前は、Anthropic 社の AI に送られて、品の形と名前、機械を探すためのラベルになります。品を直すときは、その品の形と名前も送ります。添えた写真も送りますが、くるポンは写真を保管しません。',
  note: '送るのは言葉、機械の名前、写真と、\n直す品の形と名前だけです。\n人の顔や個人の情報が写る写真は\n添えないでください。\n本名や住所も、書かないでください。',
  action: '同意して、つくる',
  back: 'やめておく',
}

/** できなかったときの、大きい言葉と添える言葉 */
const failures: Partial<Record<ApiError['code'], [title: string, note: string]>> = {
  words_refused: ['のみこめませんでした', messages.words_refused],
  make_unusable: ['形になりませんでした', messages.make_unusable],
  make_failed: ['かみきれませんでした', messages.make_failed],
  make_limit: ['おなかが、いっぱいです', messages.make_limit],
  unexpected: ['できたか、分かりません', messages.unexpected + '\nもう一度おしても、使うのは1回分です。'],
}

/** 書いている物。theme はテーマ、words は品の言葉（itemId があれば直し方）、name は品名、dress は機械の名前 */
type Writing =
  | { kind: 'theme' }
  | { kind: 'words'; itemId?: string; secret?: boolean }
  | { kind: 'name'; itemId: string }
  | { kind: 'dress' }

/** 見た目の項目だけ。画面の部品へは、機械の全部を渡さない */
const lookOf = ({ color, capsuleColor, shape }: Look): Look => ({ color, capsuleColor, shape })

/** 「名前と色と形」で選んで、まだ保存していない物。機械の番号ごとに持ち、画面を出ても残す */
const dressing = new Map<string, Look & { name: string }>()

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
  /** 直し方に添える写真 */
  const [photo, setPhoto] = useState<string>()
  /** 書きかけの言葉と、添えた写真。書くのをやめても残す */
  const [draft, setDraft] = useState('')
  const [draftPhoto, setDraftPhoto] = useState<string>()
  const [theme, setTheme] = useState('')
  /** 定番とシークレットの個数。無ければ、おまかせ */
  const [counts, setCounts] = useState<NonNullable<Job['plan']>>({})
  /** 直している途中の、機械の名前と色と形 */
  const [dress, setDress] = useState<Look & { name: string }>()
  const [sheet, setSheet] = useState<'more' | 'remove' | 'submit'>()
  const [busy, setBusy] = useState(false)
  const { data, load, scene, trouble, notice, setNotice } = useLoaded(loadWorkshop)

  const machine = machines?.find((one) => one.id === id)
  const jobs = all.filter((job) => job.machineId === id)
  const started = !!machine && (machine.items.length > 0 || jobs.length > 0)
  const editable = !!machine && canEdit(machine)
  // 始めた機械は、開いたらすぐに書ける
  useEffect(() => {
    if (machine && editable && !started) write({ kind: machine.theme === null && makesLeft(machine, jobs) >= SET_MAKES ? 'theme' : 'words' })
  }, [!machine])

  /** 審査に出せなかった訳。unsure は、出せたかどうかが分からない */
  const [refusal, setRefusal] = useState<{ code?: ApiError['code']; unsure: boolean }>()

  if (trouble && !(machine && notice))
    return (
      <Frame>
        <Trouble error={trouble} onRetry={load} />
      </Frame>
    )
  if (!machine)
    return (
      <Frame>
        {/* 始めたばかりの機械は、取り直すまで並びに無い */}
        {data && <Trouble error={new ApiError('machine_unavailable')} onRetry={load} />}
      </Frame>
    )

  const left = makesLeft(machine, all)
  const { standard, secret } = countOf(machine)
  const { title, lead, ready, end } = standing(machine, jobs)
  const job = jobs.find((one) => one.id === held)
  const item = machine.items.find((one) => one.id === (job ? job.made : held))
  /** 手に取っている番号。席の品ができて、頼み事が無くなれば、並びに戻る */
  const holding = job || item ? held : undefined
  /** テーマから作っている途中は、ほかの品を足せない */
  const batching = jobs.some((one) => (one.plan || one.batch) && isOpen(one))
  /** まだテーマも品も無い */
  const bare = machine.theme === null && !machine.items.length && !jobs.some(isOpen)
  /** 品がまだ無い席。できると、品が増える */
  const coming = jobs.filter((one) => !one.itemId && !one.made)
  /** 定番の席が残っている */
  const roomy = standard + coming.filter((one) => !one.secret).length < STANDARD.max
  const missed = jobs.filter((one) => one.state === 'failed' && !one.itemId).length
  /** 品はできたが、まだカプセルの中 */
  const hatching = job?.state === 'made' && born !== job.id
  // まだカプセルの中の品は、機械の窓にも出さない
  const sample = machine.items.find(({ id }) => !jobs.some(({ made }) => made === id))?.recipe ?? BLANK
  /** 言葉のせいで、できなかった。同じ言葉でもう一度は勧めない */
  const reword = job?.failure === 'words_refused' || job?.failure === 'make_unusable'
  /** できたかどうかが分からない。同じ番号で確かめるまで、ほかの言葉は勧めない */
  const unknown = job?.failure === 'unexpected'

  function write(next: Writing, words = '', attached?: string) {
    setWriting(next)
    if (next.kind === 'theme') {
      if (words) setTheme(words)
    } else if (next.kind !== 'words' || next.itemId) {
      setText(words)
      setPhoto(attached)
    } else if (words) {
      setDraft(words)
      setDraftPhoto(attached)
    }
  }
  function sendTheme(said: string) {
    agree()
    orderSet(id, said, counts)
    setHeld(undefined)
    setWriting(undefined)
  }
  function restyle(change: Partial<Look & { name: string }>) {
    const next = { ...dress!, ...change }
    dressing.set(id, next)
    setDress(next)
  }
  function send(said: string, itemId?: string, secret?: boolean) {
    agree()
    if (job && !isOpen(job)) dismiss(job.id)
    const next = order(id, said, itemId, secret, itemId ? photo : draftPhoto)
    setFresh(next)
    setHeld(next)
    setWriting(undefined)
    if (!itemId) {
      setDraft('')
      setDraftPhoto(undefined)
    }
  }
  function putBack() {
    if (job?.state === 'made') dismiss(job.id)
    setHeld(undefined)
  }
  /**
   * 並びの全部を保存して、サーバーの答えを見せる。保存できたら true を返す。
   * 直して変わったばかりの名前を古い物で上書きしないように、直前に取り直した並びから始める
   */
  async function save(change: (now: SetDraft) => SetDraft) {
    setBusy(true)
    setNotice(undefined)
    const saved = await loadWorkshop()
      .then((all) => {
        const { name, color, capsuleColor, shape, items } = all.find((one) => one.id === id)!
        const kept = items.map(({ id, name, secret }) => ({ id, name: name!, secret }))
        return saveSet(id, change({ name, color, capsuleColor, shape, items: kept }))
      })
      .then(() => true, setNotice)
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
  }

  /** 返事が届かなくても、取り直した機械が審査中なら、出せている */
  async function submit() {
    setBusy(true)
    let failure: ApiError['code'] | undefined
    if (!refusal?.unsure)
      await submitSet(id).catch(({ code }: ApiError) => {
        failure = code
      })
    const now = await loadWorkshop().then(
      (all) => all.find((one) => one.id === id),
      ({ code }: ApiError) => void (failure ??= code),
    )
    setBusy(false)
    if (now && !canEdit(now)) {
      buzz('pop')
      setSheet(undefined)
      // 並んだ後は作れないので、できなかった席は片付ける
      jobs.filter((one) => one.state === 'failed').forEach((one) => dismiss(one.id))
    } else setRefusal({ code: failure ?? (now ? undefined : 'machine_unavailable'), unsure: !now })
  }

  const cancel = job && (
    <Button
      label="やめる"
      onPress={() => {
        dismiss(job.id)
        setHeld(undefined)
      }}
    />
  )
  /** できなかった頼み事の、言葉かテーマを書き直す */
  function rewrite({ words, itemId, secret, photo, plan }: Job) {
    if (!plan) return write({ kind: 'words', itemId, secret }, words, photo)
    setCounts(plan)
    write({ kind: left < SET_MAKES ? 'words' : 'theme' }, words)
  }

  /** 手に取っている品。直せる機械なら、名前と言葉をなおせる */
  const revisable = editable && !hatching ? item : undefined

  return (
    <Screen
      title={machine.name}
      onBack={dress ? () => setDress(undefined) : holding ? putBack : undefined}
      tools={
        editable && (
          <>
            <Left count={left} />
            {revisable && <More onPress={() => setSheet('more')} />}
          </>
        )
      }
    >
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
        {height > 0 && (
          <Tilted when={!!holding} recipe={item?.recipe}>
            {(ref) => (
              <MakeStage
                ref={ref}
                {...scene}
                height={height}
                look={lookOf(dress ?? machine)}
                sample={sample}
                painting={!!dress}
                hand={
                  held && (job || item)
                    ? {
                        id: held,
                        // 書いている間にできた品は、書き終わってから見せる
                        item: item && !(hatching && writing) ? toScene(item, said(item, editable && left > 0)) : null,
                        secret: !!item?.secret,
                        capsule: job && {
                          color: machine.capsuleColor,
                          words: job.words,
                          fresh: held === fresh,
                          state: job.state,
                          at: job.sent?.at,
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
                  editable && left > 0 && !batching && roomy
                    ? Math.max(1, STANDARD.min - standard - coming.length)
                    : 0
                }
                editable={editable}
                onBorn={async () => setBorn(held)}
                onPaint={async (change) => restyle(change)}
                onDress={async () => setDress(dressing.get(id) ?? { name: machine.name, ...lookOf(machine) })}
                onSpin={
                  machine.status === 'live'
                    ? async () => router.push({ pathname: '/machine/[id]', params: { id } })
                    : undefined
                }
                onPick={async (seat) => {
                  // 題材を決めている間の席には、まだ見る物が無い
                  if (!jobs.some((one) => one.id === seat && one.plan && isOpen(one))) setHeld(seat)
                }}
                // できなかった席にはしまう物が無い。作っている間も場所を取り、品が出る時にカプセルを動かさない
                onPull={holding && job?.state !== 'failed' ? async () => putBack() : undefined}
                pullWords={job ? '下へ引いて、機械に入れる' : '下へ引いて、機械にもどす'}
                onName={
                  revisable && (async () => write({ kind: 'name', itemId: revisable.id }, revisable.name!))
                }
                onWords={
                  revisable && left > 0 ? async () => write({ kind: 'words', itemId: revisable.id }) : undefined
                }
                onAdd={left > 0 ? async () => write({ kind: 'words' }) : undefined}
              />
            )}
          </Tilted>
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
            <Name value={dress.name} onPress={() => write({ kind: 'dress' }, dress.name)} />
            <Button
              primary
              label="これにする"
              busy={busy}
              onPress={() =>
                save((now) => ({ ...now, ...dress })).then((saved) => {
                  if (!saved) return
                  dressing.delete(id)
                  setDress(undefined)
                })
              }
            />
          </>
        ) : job && (isOpen(job) || hatching) ? null : job?.state === 'failed' ? (
          <>
            {reword
              ? left > 0 && <Button primary label="言葉をなおす" onPress={() => rewrite(job)} />
              : (left > 0 || unknown) && <Button primary label="もう一度つくる" onPress={() => retry(job.id)} />}
            <View style={styles.row}>
              {left > 0 && !reword && !unknown && (
                <Button label="言葉をなおす" onPress={() => rewrite(job)} />
              )}
              {cancel}
            </View>
          </>
        ) : item ? null : editable && bare && left >= SET_MAKES ? (
          <Button primary label="テーマからつくる" onPress={() => write({ kind: 'theme' })} />
        ) : (
          editable && (
          <>
            {left < 1 && !end && <Text style={words.note}>{messages.make_limit}</Text>}
            {end === 'over' && <Button primary label="つくるにもどる" onPress={() => router.dismissTo('/create')} />}
            {end === 'secret' && (
              <Button
                primary
                label="シークレットの品を見る"
                onPress={() => setHeld(machine.items.find(({ secret }) => secret)!.id)}
              />
            )}
            {standard >= STANDARD.min && (
              <Button
                primary
                label="審査に出す"
                disabled={!ready}
                onPress={() => {
                  setRefusal(undefined)
                  setSheet('submit')
                }}
              />
            )}
          </>
          )
        )}
      </View>

      {writing?.kind === 'theme' && (
        <Writer
          title="どんな1台に？"
          value={theme}
          onChange={setTheme}
          max={WORDS_MAX}
          placeholder="例：お風呂セット"
          note="1品ごとに、1回分使います。"
          action="まとめてつくる"
          tools={<Left count={left} />}
          confirm={agreed() ? undefined : consent}
          onDone={sendTheme}
          onClose={() => setWriting(undefined)}
        >
          <Choice
            label="定番"
            options={[5, 6, 7, 8]}
            value={counts.standard}
            onChange={(standard) => setCounts((now) => ({ ...now, standard }))}
          />
          <Choice
            label="シークレット"
            options={[0, 1, 2]}
            value={counts.secret}
            onChange={(secret) => setCounts((now) => ({ ...now, secret }))}
          />
        </Writer>
      )}
      {writing?.kind === 'words' && (
        <Writer
          title={writing.itemId ? 'どこを、変える？' : 'なにを、つくる？'}
          value={writing.itemId ? text : draft}
          onChange={writing.itemId ? setText : setDraft}
          max={WORDS_MAX}
          placeholder={writing.itemId ? '例：ふたが開くようにする' : '例：正座するタコ'}
          note={writing.itemId ? 'いまの品が直ります。\n1回分使います。' : 'つくると、1回分使います。'}
          action={writing.itemId ? 'これで直す' : 'つくる'}
          photo={
            writing.itemId ? { value: photo, onChange: setPhoto } : { value: draftPhoto, onChange: setDraftPhoto }
          }
          tools={<Left count={left} />}
          confirm={agreed() ? undefined : consent}
          onDone={(said) => send(said, writing.itemId, writing.secret)}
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
      {(writing?.kind === 'name' || writing?.kind === 'dress') && (
        <Writer
          title={writing.kind === 'name' ? 'なんて、よぶ？' : '機械の名前は？'}
          value={text}
          onChange={setText}
          max={NAME_MAX}
          action="これにする"
          onDone={(name) => {
            setWriting(undefined)
            if (writing.kind === 'dress') restyle({ name })
            else
              void revise(
                machine.items.find((one) => one.id === writing.itemId)!,
                { name },
              )
          }}
          onClose={() => setWriting(undefined)}
        />
      )}

      {sheet === 'more' && item && (
        <Sheet title={item.name!} busy={busy} close={() => setSheet(undefined)}>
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
          <Button label="はずす" disabled={busy} onPress={() => setSheet('remove')} />
        </Sheet>
      )}
      {sheet === 'remove' && item && (
        <Confirm
          erase
          title="はずしますか？"
          action="はずす"
          busy={busy}
          onAction={() => remove(item)}
          close={() => setSheet(undefined)}
        >
          <Text style={words.body}>
            「{item.name}」は、もどせません。{'\n'}つくった1回も、もどりません。
            {left < 1 && machine.items.length === STANDARD.min && '\nもう、審査に出せなくなります。'}
          </Text>
        </Confirm>
      )}
      {sheet === 'submit' && (
        <Confirm
          title="審査に出しますか？"
          action={refusal?.unsure ? '確かめる' : '審査に出す'}
          unsure={refusal?.unsure}
          busy={busy}
          onAction={submit}
          close={() => setSheet(undefined)}
        >
          <Text style={words.body}>
            「{machine.name}」{'\n'}定番{standard}種{secret > 0 && `と、シークレット${secret}種`}
            {missed > 0 && `\nできなかった${missed}席は、入りません`}
          </Text>
          <Text style={words.note}>
            {!refusal
              ? '運営が見て、よければ並びます。\n並んだ後は、名前も中身も直せません。'
              : !refusal.code
                ? 'まだ、出していません。'
                : refusal.unsure
                  ? messages[refusal.code] + '\n出せたかどうか、まだ分かりません。'
                  : refusal.code === 'invalid_set'
                    ? 'まだ中で動いている品があるようです。\n2分ほどおいて、もう一度どうぞ。'
                    : messages[refusal.code] + '\nまだ、出していません。'}
          </Text>
        </Confirm>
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

/** 手に取った品に添える、作った時の言葉。なおせるのに言葉の無い品は、なおし始める所にする */
const said = ({ words }: Item, rewritable: boolean) => (words ? `「${words}」` : rewritable ? '言葉でなおす' : '')

/** 定番とシークレットの、いまの割合 */
function odds({ items }: Machine) {
  const line = (secret: boolean, name: string) => {
    const some = items.filter((item) => item.secret === secret)
    return some.length ? [`${name}${some.length}種　${some.length > 1 ? '各 ' : ''}${percent(some[0].rate)}`] : []
  }
  return [...line(false, '定番'), ...line(true, 'シークレット')].join('　　')
}

/** 機械の中の席。直している品の席には、カプセルが着く */
function seatsOf(machine: Machine, jobs: Job[]) {
  const capsule = ({ id, state, plan }: Job) => ({
    id,
    label:
      plan && state === 'making'
        ? '考え中'
        : { making: 'もぐもぐ中', unsure: '電波待ち', made: 'あけてみる', failed: 'できません' }[state],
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
  left: { color: color.ink, fontSize: size.note, fontWeight: '600' },
  count: { fontSize: size.brand, fontWeight: '700', fontVariant: ['tabular-nums'] },
})
