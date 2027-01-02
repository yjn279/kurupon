// Web 版をスマホの大きさで通しで操作し、コイン、品、募集の数を手元のサーバーで確かめる。画面の画像も残す。
// ブラウザーのエラーが1件でもあれば失敗する。npm run server と npx expo start --web の後に実行する
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { chromium } = require('playwright')

// npm run walk -- <all | ci> <画像の置き場所> <Web 版の URL>。ci は、描画装置の無い実行機向けの短い手順
const [, , mode = 'all', shots = 'dist/walk', APP = 'http://localhost:8081'] = process.argv
const SERVER = process.env.EXPO_PUBLIC_SERVER_URL || 'http://127.0.0.1:8788'
/** Mac では GPU で描く。既定は CPU で、何十倍も遅い */
const GPU = process.platform === 'darwin'
const ARGS = GPU ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : []
/** 1つの待ちの上限。立体を CPU で描く実行機では長く待つ */
const LIMIT = GPU ? 120_000 : 600_000

/** 撮影の情報（Exif）を持つ、1600×1200 の JPEG を作る */
async function photoFile(page) {
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 1600
    canvas.height = 1200
    const context = canvas.getContext('2d')
    context.fillStyle = '#2e9e5b'
    context.fillRect(0, 0, 1600, 1200)
    context.fillStyle = '#ffd23f'
    context.arc(800, 600, 360, 0, 7)
    context.fill()
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const jpeg = Buffer.from(drawn, 'base64')
  // 中身が空の TIFF の後ろに、目印を置く
  const exif = Buffer.from('Exif\0\0II*\0\x08\0\0\0\0\0\0\0\0\0撮影場所', 'utf8')
  const header = Buffer.from([0xff, 0xe1, 0, exif.length + 2])
  return { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpeg.subarray(0, 2), header, exif, jpeg.subarray(2)]) }
}

/** 手元のサーバーのデータを、運営として読み書きする */
const sql = (query, ...values) => api('/sql', { query, values })

async function api(path, body = {}, token) {
  const response = await fetch(SERVER + path, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const userOf = async (token) => {
  const hash = createHash('sha256').update(token).digest('hex')
  const [{ user_id }] = await sql('SELECT user_id FROM sessions WHERE token_hash = ?', hash)
  return user_id
}
const stored = (page, key) => page.evaluate((key) => localStorage.getItem(key), key)
/** アプリの利用者として、サーバーに聞く */
const asUser = async (page, fn) => api(`/rpc/${fn}`, {}, await stored(page, 'token'))
const coins = async (page) => (await asUser(page, 'my_state')).coins

// 画面の操作。ボタンは読み上げの名前で探す
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string', disabled: false })
const tap = (page, name) => button(page, name).tap()
const wait = (page, name) => button(page, name).waitFor()
const tab = (page, name) => page.getByRole('tab', { name }).tap()
// Web 版の「もどる」は、上の帯ではリンク、画面の中ではボタン
const back = (page) => {
  const named = { name: /^もどる/ }
  return page.getByRole('button', named).or(page.getByRole('link', named)).last().tap()
}
/** run をして、その依頼の返事が届くまで待つ */
async function answered(page, path, run) {
  const [response] = await Promise.all([page.waitForResponse((response) => response.url().endsWith(path)), run()])
  await response.finished()
}
const itemButton = (page, name) => page.getByRole('button', { name: new RegExp(`^${name}`) })
const owned = (page, name) => page.locator('.toy:not(.away)').and(itemButton(page, name))

/** restore を呼ぶまで、path への依頼をすべて失敗させる。1回目はサーバーに届き、返事だけが失われる */
const lose = (page, path) =>
  page.evaluate((path) => {
    const send = window.fetch
    window.dropped = 0
    window.restore = () => (window.fetch = send)
    window.fetch = async (input, ...args) => {
      if (!String(input).endsWith(path)) return send.call(window, input, ...args)
      if (!window.dropped++) await send.call(window, input, ...args)
      throw new TypeError('通信切れ')
    }
  }, path)
const restore = (page) => page.evaluate(() => window.restore())
/** path への次の依頼を1回だけ、サーバーに届けずに、サーバーの失敗として返す */
const breakOnce = (page, path) =>
  page.evaluate((path) => {
    const send = window.fetch
    window.fetch = (input, ...args) => {
      if (!String(input).endsWith(path)) return send.call(window, input, ...args)
      window.fetch = send
      return Promise.resolve(new Response('', { status: 500 }))
    }
  }, path)

// 機械の画面の、触る物。触れる時だけ出る
const coin = (page) => page.locator('.cabinet .coin')
const handle = (page) => page.locator('.cabinet .handle')
const outlet = (page) => page.locator('.cabinet .outlet')
// 手に取った物。閉じたカプセル、開いて出た品、下の帯の次の硬貨と、たなへ引く所
const capsule = (page) => page.locator('.inHand .grasp:not(.whole)')
/** 閉じたカプセルが手元に来て、触れる。印が出る */
const inHand = (page) => page.locator('.inHand .grasp:not(.whole) ~ .guide').waitFor()
const toy = (page) => page.locator('.inHand .grasp.whole')
const nextCoin = (page) => page.locator('.band .next')
const pull = (page) => page.locator('.band .pull')
/** 指で target の中央をつかみ、下へ dy だけ動かして離す。負なら上へ */
async function swipe(page, target, dy) {
  await still(page)
  const { x, y, width, height } = await target.boundingBox()
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, moved = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: x + width / 2, y: y + height / 2 + moved }],
    })
  await touch('touchStart')
  for (let i = 1; i <= 4; i++) await touch('touchMove', (dy * i) / 4)
  await touch('touchEnd')
  await cdp.detach()
}
/** 有料の硬貨は、1回目のタップでは入らず、3秒以内の2回目で入る */
async function payByTap(page) {
  const again = page.getByText('もう一度タップ')
  await coin(page).tap()
  await again.waitFor()
  // 描画の遅い機械では2回目が3秒を過ぎることがあり、その時は待ちが始め直しになる。入るまで押す
  while (await coin(page).isVisible()) await coin(page).tap()
}

/** ページが描画に使う文脈を、止めたり戻したりできるように控える。予約した次の描画も数える */
function holdDrawing() {
  const request = window.requestAnimationFrame.bind(window)
  const cancel = window.cancelAnimationFrame.bind(window)
  window.scheduled = new Set()
  window.requestAnimationFrame = (run) => {
    const id = request((time) => {
      window.scheduled.delete(id)
      run(time)
    })
    window.scheduled.add(id)
    return id
  }
  window.cancelAnimationFrame = (id) => {
    window.scheduled.delete(id)
    cancel(id)
  }
  const get = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    const context = get.call(this, type, ...args)
    if (type === 'webgl2') window.drawing ??= { canvas: this, switch: context.getExtension('WEBGL_lose_context') }
    return context
  }
}

/** 動きが止まるまで待つ。時間の間隔で見て、描画の予約を増やさない */
const still = (page) =>
  page.waitForFunction(
    () => !window.scheduled.size && document.getAnimations().every(({ playState }) => playState === 'finished'),
    undefined,
    { polling: 100 },
  )

/** iOS が描画を止めて戻す時と同じことをする。見えている絵は、触らなくても止まる前と同じに戻る */
async function interrupt(page) {
  await still(page)
  const same = await page.evaluate(async () => {
    const shown = [...document.querySelectorAll('canvas')].filter(
      (canvas) => canvas.width && canvas.checkVisibility({ visibilityProperty: true }),
    )
    const before = shown.map((canvas) => canvas.toDataURL())
    const next = (name) => new Promise((resolve) => window.drawing.canvas.addEventListener(name, resolve, { once: true }))
    const lost = next('webglcontextlost')
    window.drawing.switch.loseContext()
    await lost
    // 戻せるのは、止まった知らせの処理がすべて済んでから
    await new Promise((resolve) => setTimeout(resolve))
    // 止まっている間は手元の1枚も消える。幅を入れ直すと、中身が消える
    for (const canvas of shown) canvas.width = canvas.width
    const restored = next('webglcontextrestored')
    window.drawing.switch.restoreContext()
    await restored
    return shown.map((canvas, i) => canvas.toDataURL() === before[i])
  })
  assert.ok(same.length > 0 && same.every(Boolean), `描画が戻った後の絵が違います: ${same}`)
}

/** 指で、コインを入れ、取っ手を回し、取り出し、ひねる。位置は幅390の絵の上の値 */
async function byHand(page) {
  const cdp = await page.context().newCDPSession(page)
  const finger = (area) => {
    let box
    return async (type, x, y) => {
      if (type === 'Start') {
        // 視点が寄り終わってから、指を置く位置を測る
        await page.waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition)))
        box = await page.locator(area).boundingBox()
      }
      const scale = box.width / 390
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touch' + type,
        touchPoints: type === 'End' ? [] : [{ x: box.x + x * scale, y: box.y + y * scale }],
      })
    }
  }
  const machine = finger('.cabinet .view')
  await machine('Start', 324, 216)
  await machine('Move', 250, 230)
  await machine('Move', 190, 238)
  await machine('End')
  await handle(page).waitFor()

  /** held は、離す前に待つこと */
  const arc = async (from, to, held = async () => {}) => {
    const steps = Math.ceil(Math.abs(to - from) / 0.4)
    for (let i = 0; i <= steps; i++) {
      const a = from + ((to - from) * i) / steps
      await machine(i ? 'Move' : 'Start', 109 + 36 * Math.cos(a), 235 + 36 * Math.sin(a))
    }
    await held()
    await machine('End')
  }
  await arc(0, Math.PI)
  await handle(page).waitFor()
  // 回している途中で止まっても、取っ手の角度と操作の段階はそのまま
  await interrupt(page)
  // 玉が落ちて取っ手が動かなくなるまで、持ったままでいる
  await arc(Math.PI, 4 * Math.PI, () => outlet(page).waitFor())
  await outlet(page).tap()
  await inHand(page)
  const twist = finger('.inHand')
  await twist('Start', 230, 150)
  await twist('Move', 180, 139)
  await twist('Move', 110, 123)
  await twist('End')
  await toy(page).waitFor()
  await cdp.detach()
}

/** 手に取った品を指で払うと、向きが変わる */
async function turn(page) {
  await still(page)
  const picture = () =>
    [...document.querySelectorAll('.inHand canvas')]
      .findLast((canvas) => canvas.checkVisibility({ visibilityProperty: true }))
      .toDataURL()
  const before = await page.evaluate(picture)
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 380 }] })
  await touch('touchStart', 195)
  for (let i = 1; i <= 4; i++) await touch('touchMove', 195 + 22 * i)
  await touch('touchEnd')
  await cdp.detach()
  await page.waitForFunction(`(${picture})() !== ${JSON.stringify(before)}`)
}

async function walk(page, shoot) {
  const official = await sql('SELECT id, name FROM sets WHERE creator_id IS NULL')
  const frogs = official.find(({ name }) => name === 'いろいろなカエル')
  const prizes = await sql('SELECT id, name, secret FROM items WHERE set_id = ? ORDER BY position', frogs.id)

  // 1. 開くと、運営の機械が絵と一緒に並び、無料は10回
  const lists = []
  const listed = (response) => {
    if (/(list|get|my)_machines?$/.test(response.url())) lists.push(response.text())
  }
  page.on('response', listed)
  await page.goto(APP)
  for (const { name } of official) await wait(page, new RegExp(name))
  await page.waitForFunction(() => {
    // data-far の行は、画面から遠いので絵を描かない
    const near = [...document.querySelectorAll('.machines button:not(:has([data-far]))')]
    return near.every((button) => button.querySelector('img')?.complete)
  })
  const blank = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const context = canvas.getContext('2d', { willReadFrequently: true })
    let count = 0
    for (const image of document.querySelectorAll('.machines img')) {
      await image.decode()
      context.clearRect(0, 0, 32, 32)
      context.drawImage(image, 0, 0, 32, 32)
      if (!context.getImageData(0, 0, 32, 32).data.some(Boolean)) count++
    }
    return count
  })
  assert.equal(blank, 0)
  await page.getByLabel(/あと10回/).waitFor()
  assert.equal((await asUser(page, 'my_state')).freeRolls, 10)
  await shoot('machines')
  const me = await userOf(await stored(page, 'token'))

  // 2. 機械の品は7つ。シークレットの名前は、本文にも一覧の返事にも無い
  await tap(page, new RegExp(frogs.name))
  await coin(page).waitFor()
  await page.getByText('無料 ×10').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.prizes img').length === 7)
  page.off('response', listed)
  const answers = [await page.locator('body').innerText(), ...(await Promise.all(lists))].join()
  assert.ok(answers.includes(frogs.name))
  for (const { name } of prizes.filter(({ secret }) => secret)) assert.ok(!answers.includes(name), name)
  await shoot('machine')

  // 3. 1回まわして開ける
  if (mode === 'all') {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await byHand(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
  } else {
    await coin(page).tap()
    await handle(page).tap()
    await outlet(page).tap()
    await inHand(page)
    await capsule(page).tap()
    await toy(page).waitFor()
  }
  const opened = await sql('SELECT id FROM capsules WHERE owner_id = ? AND opened_at IS NOT NULL', me)
  assert.equal(opened.length, 1)
  await shoot('prize')

  // 4. 棚の品を手に取って回す。品は、交換できる定番にそろえる
  const [give, want, extra] = prizes.filter(({ secret }) => !secret)
  if (mode === 'all') {
    await sql('UPDATE capsules SET item_id = ? WHERE id = ?', give.id, opened[0].id)
    await swipe(page, pull(page), 80)
    await owned(page, give.name).tap()
    await toy(page).waitFor()
    await turn(page)
    await shoot('item')
    await back(page)
    await tab(page, 'まわす')
  } else {
    // 次の硬貨をタップすると機械へ戻る。硬貨はまだ入らない
    await nextCoin(page).tap()
    await page.getByText('無料 ×9').waitFor()
    await back(page)
  }

  // 5. 残りの無料を使い切ると、コインを買う入口が出る
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
  for (let no = 2; no <= 10; no++)
    await sql(
      'INSERT INTO capsules (id, item_id, pulled_by, free_on, free_no) VALUES (?, ?, ?, ?, ?)',
      randomUUID(),
      give.id,
      me,
      today,
      no,
    )
  await tab(page, 'たな')
  await tab(page, 'まわす')
  await tap(page, new RegExp(frogs.name))
  await wait(page, 'コインを買う')
  await page.getByText('あした無料').waitFor()
  assert.equal((await asUser(page, 'my_state')).freeRolls, 0)

  // 6. 支払いの確認の返事が届かなくても、受け取り直して入るのは1枚
  await tap(page, 'コインを買う')
  await tap(page, 'Appleでサインイン')
  await wait(page, '1枚　100円')
  await lose(page, '/purchases/confirm')
  await tap(page, '1枚　100円')
  await wait(page, 'コインを受け取る')
  await restore(page)
  await answered(page, '/purchases/confirm', () => tap(page, 'コインを受け取る'))
  await page.getByText('1枚 100円').and(page.locator('.price')).waitFor()
  assert.equal(await coins(page), 1)

  // 7. 回せたか分からなければ「確かめる」を出す。返事が届かないまま戻って入り直しても、減るのは1枚で、出るのは1個
  await breakOnce(page, '/roll')
  await payByTap(page)
  await wait(page, '確かめる')
  await lose(page, '/roll')
  await tap(page, '確かめる')
  await page.waitForFunction(() => window.dropped >= 2)
  await page.getByText('入ったか確かめています').waitFor()
  await back(page)
  await restore(page)
  await answered(page, '/roll', () => tap(page, new RegExp(frogs.name)))
  await handle(page).waitFor()
  assert.equal(await coins(page), 0)
  const paid = await sql('SELECT count(*) AS n FROM capsules WHERE pulled_by = ? AND free_on IS NULL', me)
  assert.equal(paid[0].n, 1)

  // 開ける通信に失敗したら、カプセルをタップしてやり直す。次の硬貨を上へはじくと、機械へ戻る
  await handle(page).tap()
  await outlet(page).tap()
  await inHand(page)
  await breakOnce(page, '/open_capsule')
  await capsule(page).tap()
  await page.getByText('カプセルは「たな」にもあります').waitFor()
  await inHand(page)
  await capsule(page).tap()
  await toy(page).waitFor()
  // 出る品は選べないので、交換に出す品と重ならない定番にそろえる
  await sql('UPDATE capsules SET item_id = ? WHERE pulled_by = ? AND free_on IS NULL', extra.id, me)
  await swipe(page, nextCoin(page), -80)
  await wait(page, 'コインを買う')
  if (mode === 'ci') return

  // 8. 交換に出し、相手が応じると、持ち主が替わる
  await back(page)
  await tab(page, 'たな')
  await owned(page, give.name).tap()
  await tap(page, '交換に出す')
  await page.locator('.group', { hasText: frogs.name }).getByRole('button', { name: want.name }).tap()
  await answered(page, '/offer_trade', () => page.locator('.swap .main').tap())
  const offers = await sql('SELECT id, capsule_id FROM trades WHERE offered_by = ?', me)
  assert.equal(offers.length, 1)

  const { token: partner } = await api('/auth/anonymous')
  const other = await userOf(partner)
  await sql('UPDATE users SET apple_sub = ? WHERE id = ?', randomUUID(), other)
  const theirs = randomUUID()
  await sql(
    'INSERT INTO capsules (id, item_id, owner_id, opened_at) VALUES (?, ?, ?, ?)',
    theirs,
    want.id,
    other,
    new Date().toISOString(),
  )
  // 「こうかん」を開いたままだと、そこで入れ替わりを見せて済みになることがある
  await page.goto('about:blank')
  await api('/rpc/accept_trade', { id: offers[0].id, give_item_id: give.id, want_item_id: want.id }, partner)

  await page.goto(APP)
  // 入れ替わりは、見せた時に「見た」と記録する
  await answered(page, '/see_trade', () => tab(page, 'たな'))
  await page.getByText('入れ替わりました').waitFor()
  await back(page)
  const ownerOf = async (id) => (await sql('SELECT owner_id FROM capsules WHERE id = ?', id))[0].owner_id
  assert.deepEqual([await ownerOf(offers[0].capsule_id), await ownerOf(theirs)], [other, me])
  await owned(page, want.name).waitFor()
  await owned(page, give.name).waitFor({ state: 'detached' })
  await shoot('traded')

  // 9. コインで機械を始め、言葉から品を作る。同意するまで、言葉は AI に送らない
  let asked = 0
  page.on('request', (request) => (asked += request.method() === 'POST' && request.url().includes('/make/')))
  await tab(page, 'つくる')
  await tap(page, 'コインを買う')
  await answered(page, '/purchases/confirm', () => tap(page, '10枚　1,000円'))
  await wait(page, 'コイン3枚ではじめる')
  assert.equal(await coins(page), 10)
  await answered(page, '/start_set', () => tap(page, 'コイン3枚ではじめる'))
  assert.equal(await coins(page), 7)
  const [{ id: machine }] = await sql('SELECT id FROM sets WHERE creator_id = ?', me)
  // テーマを書く画面が開いてから閉じて、1品ずつ作る
  await page.locator('textarea').waitFor()
  await back(page)
  await tap(page, '空いた席')
  await page.locator('textarea').fill('雨やどりするポスト')
  // 写真を1枚添える。外して、添え直せる
  const file = await photoFile(page)
  const attach = async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap(page, '写真を添える')])
    await chooser.setFiles(file)
  }
  await attach()
  await tap(page, '写真を外す')
  await attach()
  await wait(page, '写真を外す')
  await shoot('attached')
  await tap(page, 'つくる')
  await wait(page, '同意して、つくる')
  assert.equal(asked, 0)
  const [request] = await Promise.all([
    page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/make/item')),
    tap(page, '同意して、つくる'),
  ])
  // 送るのは長い辺が1024の JPEG で、撮影の情報は無い。品ができたら、端末に残さない
  const { photo } = request.postDataJSON()
  assert.ok(photo.startsWith('/9j/') && !Buffer.from(photo, 'base64').includes('Exif'))
  const size = await page.evaluate(async (photo) => {
    const { width, height } = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${photo}`)).blob())
    return [width, height]
  }, photo)
  assert.deepEqual(size, [1024, 768])
  await toy(page).waitFor()
  assert.equal(asked, 1)
  const kept = await stored(page, 'makes')
  assert.ok(kept.includes('雨やどりするポスト') && !kept.includes('/9j/'), kept.slice(0, 200))
  const makesLeft = async () => (await asUser(page, 'my_machines')).find(({ id }) => id === machine).makesLeft
  assert.equal(await makesLeft(), 19)
  // 名前と言葉は、その文字をタップしてなおす。下へ引くと、機械に入る
  await shoot('made')
  await tap(page, '「雨やどりするポスト」')
  await page.getByText('どこを、変える？').waitFor()
  await back(page)
  await swipe(page, pull(page), 80)
  await wait(page, '空いた席')
  await shoot('making')

  // 10. 審査に出し、承認すると一覧に並ぶ
  for (const position of [2, 3, 4])
    await sql(
      'INSERT INTO items (id, set_id, position, name, recipe) SELECT ?, ?, ?, ?, recipe FROM items WHERE id = ?',
      randomUUID(),
      machine,
      position,
      `しな${position}`,
      give.id,
    )
  await page.reload()
  await tap(page, '審査に出す')
  await page.getByText('審査に出しますか？').waitFor()
  await answered(page, '/submit_set', () => button(page, '審査に出す').last().tap())
  const name = `通し${randomUUID().slice(0, 8)}`
  const approved = await sql(
    "UPDATE sets SET status = 'live', name = ? WHERE id = ? AND status = 'pending' RETURNING id",
    name,
    machine,
  )
  assert.equal(approved.length, 1)
  await back(page)
  await tab(page, 'まわす')
  await wait(page, new RegExp(name))
  await shoot('live')
  // 同じサーバーで繰り返し流しても、運営の機械が一覧の1ページ目に残るように、下げる
  await sql("UPDATE sets SET status = 'closed' WHERE id = ?", machine)

  // 11. 退会すると、サーバーにも端末にも前の利用者の物が残らず、新しい匿名で始まる
  const before = await stored(page, 'token')
  const consent = 'words-items-names-and-photos-to-ai'
  assert.ok((await stored(page, consent)) && (await stored(page, 'once')))
  await tap(page, 'このアプリについて')
  await tap(page, '退会')
  await tap(page, '退会の確認へ')
  await tap(page, '退会する')
  // 退会は、確かめのために古い利用者を読んでから始まる。済んだかは、替わったトークンで見る
  await page.waitForFunction((before) => localStorage.getItem('token') !== before, before)
  await page.getByRole('button', { name: '退会する' }).waitFor({ state: 'detached' })
  await page.goto(APP)
  await wait(page, new RegExp(frogs.name))
  const fresh = await asUser(page, 'my_state')
  assert.deepEqual([fresh.anonymous, fresh.freeRolls, fresh.coins], [true, 10, 0])
  assert.equal((await sql('SELECT count(*) AS n FROM users WHERE id = ?', me))[0].n, 0)
  assert.deepEqual([await stored(page, 'makes'), await stored(page, 'once'), await stored(page, consent)], ['[]', null, null])
  await shoot('restarted')
}

async function main() {
  assert.ok(['all', 'ci'].includes(mode), `all か ci を指定する: ${mode}`)
  mkdirSync(shots, { recursive: true })
  const browser = await chromium.launch({ args: ARGS })
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      hasTouch: true,
      isMobile: true,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(LIMIT)
    await page.addInitScript(holdDrawing)
    const errors = []
    const note = (error) => {
      console.error(error)
      errors.push(String(error))
    }
    page.on('pageerror', note)
    page.on('console', (message) => message.type() === 'error' && note(message.text()))
    const started = Date.now()
    const shoot = async (name) => {
      await page.screenshot({ path: join(shots, `${name}.png`) })
      console.log(name, `${Math.round((Date.now() - started) / 1000)}秒`)
    }
    await walk(page, shoot).catch(async (error) => {
      // 止まった時の画面を、手がかりに残す
      await shoot('failed')
      throw error
    })
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
