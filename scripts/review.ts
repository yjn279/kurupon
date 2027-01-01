// 審査待ちのセットを、アプリと同じ描き方で並べたページを手元に出す。
// 運営の鍵は .env の SUPABASE_SECRET_KEY から読み、このスクリプトの中だけで使う
import { createClient } from '@supabase/supabase-js'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { resolve, sep } from 'node:path'

const PORT = 8790

process.loadEnvFile()
const { EXPO_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env
if (!url || !key) throw new Error('.env に EXPO_PUBLIC_SUPABASE_URL と SUPABASE_SECRET_KEY が要ります')
const admin = createClient(url, key, { auth: { persistSession: false } })

/** ページが読める物。描く仕組みと、three だけ */
const OPEN = ['src/recipe', 'supabase/functions/_shared/recipe', 'node_modules/three'].map(
  (path) => resolve(path) + sep,
)

async function pending() {
  const { data, error } = await admin
    .from('sets')
    .select('id, name, color, capsule_color, shape, set_labels (labels (id, name)), items (id, name, words, secret, recipe)')
    .eq('status', 'pending')
    .order('created_at')
    .order('secret', { referencedTable: 'items' })
    .order('position', { referencedTable: 'items' })
  if (error) throw error
  return data
}

const page = (sets: unknown) => `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>くるポンの審査</title>
<style>
body { margin:0 auto; max-width:1080px; padding:32px 24px; font-family:-apple-system, system-ui, sans-serif; font-weight:700; line-height:1.5; color:#121933; background:#fff }
h1 { font-size:26px; margin:0 }
section { border-top:1px solid #dcdde1; margin-top:32px; padding-top:24px }
header { display:flex; align-items:center; gap:16px }
header img { width:172px; aspect-ratio:1 }
h2 { font-size:26px; margin:0 }
code { font-size:15px; font-weight:400; user-select:all }
ul { display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:32px 16px; margin:24px 0 0; padding:0; list-style:none }
li img { display:inline-block; width:50%; aspect-ratio:1 }
b { display:block; font-size:18px }
p { margin:0 }
i { color:#193fff; font-style:normal; font-size:13px }
.error { color:#d9143a; white-space:pre-wrap }
</style>
<script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<h1></h1>
<script type="module">
import { machinePhoto, getStudio } from '/src/recipe/photos.ts'
import { buildToy } from '/src/recipe/model.ts'
import { TOY_VIEW } from '/src/recipe/studio.ts'

const sets = ${JSON.stringify(sets).replaceAll('<', '\\u003c')}
const add = (parent, tag, text = '') => {
  const element = parent.appendChild(document.createElement(tag))
  element.textContent = text
  return element
}
document.querySelector('h1').textContent = sets.length ? '審査待ち ' + sets.length + '台' : '審査待ちは、ありません'

const drawings = []
for (const { id, name, color, capsule_color: capsuleColor, shape, set_labels: labels, items } of sets) {
  const section = add(document.body, 'section')
  const header = add(section, 'header')
  const machine = add(header, 'img')
  const words = add(header, 'div')
  add(words, 'h2', name)
  add(words, 'code', id)
  add(words, 'p', 'ラベル：' + (labels.map((label) => label.labels.name).join('、') || 'なし'))
  drawings.push([words, async () => (machine.src = await machinePhoto({ color, capsuleColor, shape }, items[0].recipe, 344))])
  const list = add(section, 'ul')
  for (const item of items) {
    const entry = add(list, 'li')
    const sides = [add(entry, 'img'), add(entry, 'img')]
    if (item.secret) add(entry, 'i', 'シークレット')
    add(entry, 'b', item.name)
    add(entry, 'span', '「' + item.words + '」')
    // 小さい文字や、重なって隠れた文字も読めるように
    const written = item.recipe.parts.flatMap(({ text }) => text ?? [])
    if (written.length) add(entry, 'p', '品の中の文字：' + written.join('、'))
    // 裏に書かれた文字も見えるように、前と後ろから撮る
    drawings.push([entry, async () => {
      const model = buildToy(item.recipe)
      const frame = getStudio().frame(model, 480, TOY_VIEW, model)
      sides.forEach((side, i) => {
        frame.turn(TOY_VIEW.yaw + 180 * i, TOY_VIEW.pitch)
        side.src = frame.draw(14).toDataURL()
      })
      frame.dispose()
      model.dispose()
    }])
  }
}
for (const [place, draw] of drawings) {
  await new Promise(requestAnimationFrame)
  await draw().catch((error) => (add(place, 'p', String(error)).className = 'error'))
}
document.body.dataset.drawn = 'true'
</script>
</html>`

async function answer(path: string): Promise<[type: string, body: string]> {
  if (path === '/') return ['text/html; charset=utf-8', page(await pending())]
  const file = resolve('.' + path)
  if (!OPEN.some((folder) => file.startsWith(folder))) throw new Error(`開けません: ${path}`)
  const source = await readFile(file, 'utf8')
  return ['text/javascript; charset=utf-8', file.endsWith('.ts') ? stripTypeScriptTypes(source) : source]
}

createServer((request, response) => {
  answer(decodeURIComponent(new URL(request.url!, 'http://localhost').pathname)).then(
    ([type, body]) => response.writeHead(200, { 'Content-Type': type }).end(body),
    (error) => {
      console.error(error)
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end(String(error))
    },
  )
}).listen(PORT, '127.0.0.1', () => console.log(`審査の下見: http://127.0.0.1:${PORT}`))
