// 確認用のデータを手元のサーバーに入れる。別の人が作った並んでいる機械と審査待ちのセット、その人が出している交換2件
import { createClient } from '@supabase/supabase-js'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { DESIGNS, recolor } from './store.ts'

const status = JSON.parse(
  execFileSync('node_modules/.bin/supabase', ['status', '-o', 'json', '--agent', 'no'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }),
)
const connect = (key: string) => createClient(status.API_URL, key, { auth: { persistSession: false } })
const admin = connect(status.SECRET_KEY)
const seller = connect(status.PUBLISHABLE_KEY)

function ok<Data>({ data, error }: { data: Data; error: unknown }): NonNullable<Data> {
  if (error) throw error
  return data!
}

const signedUp = ok(await seller.auth.signUp({ email: `${randomUUID()}@example.com`, password: randomUUID() }))
const creator = signedUp.user!.id

const [tako, fan, otter, post] = DESIGNS
const variant = (design: (typeof DESIGNS)[number], name: string, ink: Parameters<typeof recolor>[1]) => ({
  name,
  recipe: recolor(design.recipe, ink),
})
const lineup = [
  tako,
  fan,
  otter,
  post,
  variant(tako, '青い舟のたこ', 'azure'),
  variant(fan, '桃色の扇風機', 'pink'),
  variant(otter, '夕焼けラッコ', 'orange'),
  variant(post, '速達ポスト', 'blue'),
  // ここからシークレット
  variant(fan, '真っ赤な扇風機', 'red'),
  variant(post, '金運ポスト', 'lemon'),
]

async function addSet(
  name: string,
  color: string,
  setStatus: 'live' | 'pending',
  items: typeof lineup,
  standard: number,
  labels: number[],
) {
  const set = ok(
    await admin.from('sets').insert({ creator_id: creator, name, color, capsule_color: color, shape: 'box', status: setStatus }).select('id').single(),
  )
  ok(await admin.from('set_labels').insert(labels.map((label_id) => ({ set_id: set.id, label_id }))).select('set_id'))
  return ok(
    await admin
      .from('items')
      .insert(
        items.map((item, position) => ({
          set_id: set.id,
          position,
          name: item.name,
          recipe: item.recipe,
          words: item.name,
          secret: position >= standard,
        })),
      )
      .select('id, position')
      .order('position'),
  )
}

const items = await addSet('まちかど雑貨', '#193fff', 'live', lineup, 8, [8, 18, 24])
await addSet('審査まちの机', '#ff2145', 'pending', lineup.slice(0, 4), 4, [8, 18])

for (const [give, want] of [
  [0, 1],
  [8, 9],
]) {
  ok(
    await admin
      .from('capsules')
      .insert({ item_id: items[give].id, owner_id: creator, opened_at: new Date().toISOString() })
      .select('id'),
  )
  const { error } = await seller.rpc('offer_trade', {
    id: randomUUID(),
    give_item_id: items[give].id,
    want_item_id: items[want].id,
  })
  if (error) throw error
}
console.log('確認用の機械1台、審査待ち1つ、交換2件を入れました')
