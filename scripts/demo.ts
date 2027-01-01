// 確認用のデータを手元のサーバーに入れる。別の人が作った並んでいる機械と審査待ちのセット、その人が出している交換2件
import { createHash, randomUUID } from 'node:crypto'
import { DESIGNS, recolor } from './store.ts'

const url = process.env.EXPO_PUBLIC_SERVER_URL || 'http://127.0.0.1:8788'

async function post(path: string, body: object = {}, token?: string): Promise<any> {
  const response = await fetch(new URL(path, url), {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const sql = (query: string, ...values: (string | number)[]) => post('/sql', { query, values })

const { token } = await post('/auth/anonymous')
const [{ user_id: creator }] = await sql(
  'SELECT user_id FROM sessions WHERE token_hash = ?',
  createHash('sha256').update(token).digest('hex'),
)
await sql('UPDATE users SET apple_sub = ? WHERE id = ?', randomUUID(), creator)

const [tako, fan, otter, mailbox] = DESIGNS
const variant = (design: (typeof DESIGNS)[number], name: string, ink: Parameters<typeof recolor>[1]) => ({
  name,
  recipe: recolor(design.recipe, ink),
})
const lineup = [
  tako,
  fan,
  otter,
  mailbox,
  variant(tako, '青い舟のたこ', 'azure'),
  variant(fan, '桃色の扇風機', 'pink'),
  variant(otter, '夕焼けラッコ', 'orange'),
  variant(mailbox, '速達ポスト', 'blue'),
  // ここからシークレット
  variant(fan, '真っ赤な扇風機', 'red'),
  variant(mailbox, '金運ポスト', 'lemon'),
]

async function addSet(
  name: string,
  color: string,
  status: 'live' | 'pending',
  items: typeof lineup,
  standard: number,
  labels: number[],
) {
  const id = randomUUID()
  await sql(
    "INSERT INTO sets (id, creator_id, name, color, capsule_color, shape, status) VALUES (?, ?, ?, ?, ?, 'box', ?)",
    id,
    creator,
    name,
    color,
    color,
    status,
  )
  for (const label of labels) await sql('INSERT INTO set_labels (set_id, label_id) VALUES (?, ?)', id, label)
  const ids: string[] = []
  for (const [position, item] of items.entries()) {
    ids.push(randomUUID())
    await sql(
      'INSERT INTO items (id, set_id, position, name, recipe, words, secret) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ids[position],
      id,
      position,
      item.name,
      JSON.stringify(item.recipe),
      item.name,
      Number(position >= standard),
    )
  }
  return ids
}

const items = await addSet('まちかど雑貨', '#193fff', 'live', lineup, 8, [8, 18, 24])
await addSet('審査まちの机', '#ff2145', 'pending', lineup.slice(0, 4), 4, [8, 18])

for (const [give, want] of [
  [0, 1],
  [8, 9],
]) {
  await sql(
    'INSERT INTO capsules (id, item_id, owner_id, opened_at) VALUES (?, ?, ?, ?)',
    randomUUID(),
    items[give],
    creator,
    new Date().toISOString(),
  )
  await post('/rpc/offer_trade', { id: randomUUID(), give_item_id: items[give], want_item_id: items[want] }, token)
}
console.log('確認用の機械1台、審査待ち1つ、交換2件を入れました')
