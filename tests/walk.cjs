// Web 版をスマホの大きさで操作して、画面の画像を残す。
// まわす側（play）、作る側（make）、機械が多い時（many）に分かれ、それぞれ新しい利用者が始める。
// ブラウザーのエラーが1件でもあれば失敗する。
// npm run server、npm run store、npm run demo、npx expo start --web の後に実行する
const { createClient } = require('@supabase/supabase-js')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { chromium } = require('playwright')

// npm run walk -- <play | make | many | all> <画像の置き場所> <Web 版の URL>。何も付けなければ all
const [, , part = 'all', shots = 'dist/walk', URL = 'http://localhost:8081'] = process.argv
/** この環境では立体を CPU で描くので、長く待つ */
const DRAWING = 600_000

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
    if (type === 'webgl2') {
      window.drawing ??= { canvas: this, switch: context.getExtension('WEBGL_lose_context') }
    }
    return context
  }
}

/**
 * iOS が描画を止めて戻す時と同じことをする。止まっている間は、手元の1枚も消える。
 * 見えている1枚のそれぞれが、触らなくても止まる前と同じ絵に戻る
 */
async function interrupt(page) {
  // 手を離した後の動きは描画の予約で進むので、予約が無くなるまで待つ。確かめる側は時間の間隔で見て、予約を増やさない
  await page.waitForFunction(
    () => !window.scheduled.size && document.getAnimations().every(({ playState }) => playState === 'finished'),
    undefined,
    { timeout: DRAWING, polling: 100 },
  )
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
    // 幅を入れ直すと、中身が消える
    for (const canvas of shown) canvas.width = canvas.width
    const restored = next('webglcontextrestored')
    window.drawing.switch.restoreContext()
    await restored
    return shown.map((canvas, i) => canvas.toDataURL() === before[i])
  })
  assert.ok(same.length > 0 && same.every(Boolean), `描画が戻った後の絵が違います: ${same}`)
}

/** 一覧の絵を描いている途中で描画が止まっても、白い絵は残らない */
async function interruptList(page) {
  await page.waitForFunction(() => window.drawing, undefined, { timeout: DRAWING })
  await page.evaluate(async () => {
    window.drawing.switch.loseContext()
    await new Promise((resolve) => setTimeout(resolve, 1000))
    window.drawing.switch.restoreContext()
  })
}

async function machines(page, shoot) {
  await page.goto(URL)
  await interruptList(page)
  const names = ['いろいろなカエル', 'ちいさな食品サンプル', '押したくなるボタン', 'なつかしの遊び', 'コップのお客さん']
  for (const name of ['まちかど雑貨', ...names]) await page.getByRole('button', { name }).waitFor()
  const drawn = () => {
    // data-far の行は、画面から遠いので絵を描かない
    const buttons = [...document.querySelectorAll('.machines button:not(:has([data-far]))')]
    return buttons.every((button) => button.querySelector('img')?.complete) && document.getAnimations().length === 0
  }
  await page.waitForFunction(drawn, undefined, { timeout: DRAWING })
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
  await page.getByLabel('きょうの無料、あと10回。あと7日で1回ふえます', { exact: true }).waitFor()
  await shoot('machines')
}

/** 新しい利用者が開いた画面 */
async function visitor(browser, errors) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
  })
  page.setDefaultTimeout(DRAWING)
  await page.addInitScript(holdDrawing)
  // iPhone の画面の上下の余白
  const cdp = await page.context().newCDPSession(page)
  const insets = { top: 47, topMax: 47, bottom: 34, bottomMax: 34 }
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets })
  page.on('pageerror', (error) => {
    console.error(error)
    errors.push(String(error))
  })
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.error(message.text())
      errors.push(message.text())
    }
  })
  return page
}

/** まわす側。引いて、買って、眺めて、交換し、通報する */
async function turning(browser, page, shoot, errors) {
  for (const step of [machines, emptyShelf, byHand, shop, resume, look]) {
    await step(page, shoot)
    console.log(step.name)
  }
  await trade(page, await visitor(browser, errors), shoot, errors)
  console.log('trade')
  await friends(page, await visitor(browser, errors), shoot)
  console.log('friends')
  for (const step of [moderation, reduced]) {
    await step(page, shoot)
    console.log(step.name)
  }
}

/** 作る側の始まり。無料の回で棚に品を1個持つ。「つくる」はコインが足りないので、買う画面で本登録して買い、12枚持つ。買えると、買う所は閉じる */
async function register(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(URL)
  await tap(page, 'ちいさな食品サンプル')
  await tap(page, '無料コインを入れる')
  await tap(page, '取っ手をまわす')
  await tap(page, 'カプセルを取り出す')
  await say(page, 'ひねってあける')
  await wait(page, 'さわる')
  await tap(page, 'たなへ')
  await tab(page, 'まわす')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await tab(page, 'つくる')
  await tap(page, 'コインを買う')
  await tap(page, 'Appleでサインイン')
  await tap(page, '1枚　100円')
  await reading(page, '手持ち　1枚（あと2枚）')
  await tab(page, 'まわす')
  for (let coins = 1; coins < 12; coins++) {
    await tap(page, `コイン ${coins}枚`)
    await tap(page, '1枚　100円')
    await wait(page, `コイン ${coins + 1}枚`)
  }
}

/** 作る側。機械を作って審査に出し、並んだ後まで進めて、退会する */
async function making(browser, page, shoot, errors) {
  await register(page)
  console.log('register')
  const machine = await create(page, shoot, errors)
  console.log('create')
  await review(page, shoot, machine)
  console.log('review')
  await second(page, shoot)
  console.log('second')
  await together(page, shoot, errors)
  console.log('together')
  await stamped(await visitor(browser, errors), shoot)
  console.log('stamped')
  await about(page, shoot)
  console.log('about')
}

/** 機械が多い時。3000台を足したままにするので、ほかの段がすべて済んでから流す */
async function many(browser, page, shoot, errors) {
  await thousands(browser, shoot, errors)
}

async function main() {
  const walks = { play: [turning], make: [making], many: [many], all: [turning, making, many] }[part]
  assert.ok(walks, `play、make、many、all のどれかを指定する: ${part}`)
  mkdirSync(shots, { recursive: true })
  const browser = await chromium.launch()
  try {
    const errors = []
    for (const walk of walks) {
      const page = await visitor(browser, errors)
      let before = true
      page.on('response', async (response) => {
        if (before && /(list|get|my)_machines?$/.test(response.url()) && (await response.text()).includes('おうさまの休日'))
          errors.push('シークレットの名前')
        if (response.url().endsWith('/open_capsule')) before = false
      })
      const shoot = async (name, of = page) => {
        await of.screenshot({ path: join(shots, `${name}.png`) })
        console.log('撮影', name)
      }
      await walk(browser, page, shoot, errors)
      await page.close()
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

const button = (page, name) => page.getByRole('button', { name, exact: true, disabled: false })
const tap = (page, name) => button(page, name).tap({ timeout: DRAWING })
const wait = (page, name) => button(page, name).waitFor({ timeout: DRAWING })
const tab = (page, name) => page.getByRole('tab', { name }).tap()
/** 読み上げにだけ出ているボタンを、読み上げから操作するように押す */
const say = (page, name) => button(page, name).dispatchEvent('click', undefined, { timeout: DRAWING })
/** 見えている品の絵がそろうまで待つ */
const drawn = (page, places) =>
  page.waitForFunction(
    (places) => {
      const all = [...document.querySelectorAll(places)].filter(
        (place) => place.offsetParent && !place.querySelector('[data-far]'),
      )
      const still = document.getAnimations().every(({ playState }) => playState === 'finished')
      return still && all.length > 0 && all.every((place) => place.querySelector('img')?.complete)
    },
    places,
    { timeout: DRAWING },
  )
const reading = (page, words) => page.getByText(words, { exact: false }).first().waitFor({ timeout: DRAWING })

async function emptyShelf(page, shoot) {
  await tab(page, 'たな')
  await reading(page, 'まだ、からっぽ')
  await drawn(page, '.toy')
  await shoot('shelf-empty')
  await tap(page, 'まわしにいく')
}

/** 次の1回だけ通信を落とす。reaches なら、サーバーには届いて返事だけが失われる */
const lose = (page, path, reaches) =>
  page.evaluate(
    ([path, reaches]) => {
      const send = window.fetch
      window.fetch = async function (input, ...args) {
        if (!String(input).endsWith(path)) return send.call(window, input, ...args)
        window.fetch = send
        if (reaches) await send.call(window, input, ...args)
        throw new TypeError('通信切れ')
      }
    },
    [path, reaches],
  )

async function byHand(page, shoot) {
  const cdp = await page.context().newCDPSession(page)
  /** 幅390の絵の上の位置で、指を動かす */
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
  await tap(page, 'いろいろなカエル')
  await wait(page, '無料コインを入れる')
  // 描画が戻らないときは、失敗の画面にせず、画面の中身を読み込み直す
  const reloaded = page.waitForEvent('load', { timeout: 60_000 })
  await page.evaluate(() => window.drawing.switch.loseContext())
  await reloaded
  await wait(page, '無料コインを入れる')
  await page.goto(URL)
  await tap(page, 'いろいろなカエル')
  await wait(page, '無料コインを入れる')
  assert.equal(await page.locator('.prizes img').count(), 7)
  await reading(page, '約16.17%')
  await reading(page, 'シークレット　3%')
  assert.doesNotMatch(await page.locator('body').innerText(), /おうさまの休日/)
  await shoot('machine')
  await interrupt(page)
  const touch = finger('.cabinet .view')
  await touch('Start', 324, 216)
  await touch('Move', 250, 230)
  await shoot('coin')
  await touch('Move', 190, 238)
  await touch('End')
  await wait(page, '取っ手をまわす')
  await shoot('inserted')
  await page.evaluate(() => {
    window.bumps = []
    navigator.vibrate = (pattern) => {
      window.bumps.push(pattern)
      return true
    }
  })
  /** held は、離す前に待つこと */
  const arc = async (from, to, held = async () => {}) => {
    const steps = Math.ceil(Math.abs(to - from) / 0.4)
    for (let i = 0; i <= steps; i++) {
      const a = from + ((to - from) * i) / steps
      await touch(i ? 'Move' : 'Start', 109 + 36 * Math.cos(a), 235 + 36 * Math.sin(a))
    }
    await held()
    await touch('End')
  }
  const ticks = () => page.evaluate(() => window.bumps.filter(([ms]) => ms === 45).length)
  await arc(0, -Math.PI / 2)
  assert.equal(await ticks(), 0)
  await arc(0, Math.PI)
  await wait(page, '取っ手をまわす')
  await shoot('half')
  // 回している途中で止まっても、取っ手の角度と操作の段階はそのまま
  await interrupt(page)
  assert.ok((await ticks()) >= 5)
  // 玉が落ちて取っ手が動かなくなるまで、持ったままでいる
  await arc(Math.PI, 4 * Math.PI, () => page.locator('.outlet').waitFor({ timeout: DRAWING }))
  await wait(page, 'カプセルを取り出す')
  assert.ok((await ticks()) >= 11)
  await shoot('dropped')
  // 取っ手から指を離した直後は視点が動くので、受け口が止まって押せるようになってから押す
  await page.locator('.outlet').tap()
  await wait(page, 'ひねってあける')
  await shoot('capsule')
  const twist = finger('.inHand')
  await twist('Start', 230, 150)
  await twist('Move', 180, 139)
  await shoot('twist')
  await twist('Move', 110, 123)
  await twist('End')
  await wait(page, 'さわる')
  await page.waitForFunction(() => document.getAnimations().length === 0, undefined, { timeout: DRAWING })
  await shoot('prize')
  await interrupt(page)
  await twist('Start', 204, 190)
  await twist('Move', 278, 175)
  await twist('End')
  await page.waitForTimeout(650)
  await shoot('turned')
  await say(page, 'さわる')
  await wait(page, 'さわる')
  await cdp.detach()
}

async function shop(page, shoot) {
  // 初めての日の無料は10回。残りの9回を回してから、コインへ進む
  for (let n = 0; n < 9; n++) {
    await tap(page, 'もう一度まわす')
    await tap(page, '無料コインを入れる')
    await tap(page, '取っ手をまわす')
    await tap(page, 'カプセルを取り出す')
    await say(page, 'ひねってあける')
    await wait(page, 'さわる')
  }
  await tap(page, 'もう一度まわす')
  await wait(page, 'コインを買う')
  await shoot('empty')
  await tap(page, 'コインを買う')
  await wait(page, 'Appleでサインイン')
  await shoot('sign-in')
  await tap(page, 'Appleでサインイン')
  const ten = '10枚　1,000円'
  await wait(page, ten)
  await shoot('shop')
  await page.evaluate(() => localStorage.setItem('web-store', 'cancel'))
  await tap(page, ten)
  await reading(page, '買うのをやめました')
  await shoot('cancel')
  await page.evaluate(() => localStorage.setItem('web-store', 'pending'))
  await lose(page, '/start_purchase', false)
  await tap(page, ten)
  await reading(page, '電波が')
  await shoot('network')
  await tap(page, ten)
  await reading(page, 'おうちの人の返事')
  await reading(page, '今月はあと9,000円分、')
  await shoot('pending')
  await page.evaluate(() => localStorage.removeItem('web-store'))
  await lose(page, '/confirm-purchase', false)
  await tap(page, ten)
  await reading(page, 'お支払いは済んでいます')
  await wait(page, 'コインを受け取る')
  assert.equal(await button(page, ten).count(), 0)
  await shoot('unconfirmed')
  await tap(page, 'コインを受け取る')
  await wait(page, 'コイン 10枚')
  await wait(page, 'コインを1枚入れる')
  await shoot('paid')
  // 途中の1回だけ、サーバーには届く。画面を離れて戻っても、入れた1回のまま
  for (let n = 0; n < 10; n++) await lose(page, '/roll', n === 5)
  await tap(page, 'コインを1枚入れる')
  await reading(page, '入ったか確かめています')
  await page.getByRole('button', { name: '確認中…', exact: true, disabled: true }).waitFor()
  await shoot('roll-unsure')
  await tap(page, 'もどる')
  await page.getByRole('button', { name: 'いろいろなカエル' }).tap()
  await reading(page, '入ったか確かめています')
  await wait(page, '取っ手をまわす')
  await page.getByRole('button', { name: 'コイン 9枚' }).waitFor()
  await shoot('nine')
  await tap(page, '取っ手をまわす')
  await wait(page, 'カプセルを取り出す')
  await shoot('paid-drop')
}

async function resume(page, shoot) {
  await tap(page, 'もどる')
  await tap(page, '未開封 1')
  await reading(page, 'あけていないカプセル')
  await drawn(page, '.toy')
  await shoot('unopened')
  await tap(page, 'いろいろなカエルのカプセルをあける')
  await lose(page, '/open_capsule', true)
  await say(page, 'ひねってあける')
  await reading(page, '電波が')
  await wait(page, 'もう一度あける')
  await reading(page, '「たな」にも')
  await shoot('open-failed')
  await tap(page, 'もう一度あける')
  await wait(page, 'さわる')
  await tap(page, 'たなへ')
  await reading(page, 'ぜんぶで11個')
  await page.getByText('あけていないカプセル').waitFor({ state: 'hidden' })
  await drawn(page, '.toy')
  await shoot('shelf')
  await tab(page, 'まわす')
  await tap(page, 'コイン 9枚')
  await page.evaluate(() => localStorage.setItem('web-store', 'pending'))
  for (let n = 7; n >= 0; n--) {
    await tap(page, '10枚　1,000円')
    await reading(page, n ? `今月はあと${n},000円分、` : '今月はここまで')
  }
  await page.evaluate(() => localStorage.removeItem('web-store'))
  await tap(page, '閉じる')
  await tap(page, 'コイン 9枚')
  await reading(page, '今月はここまで')
  await shoot('limit')
  await tap(page, '閉じる')
}

/** 棚の品を手に取り、向きを変え、触る */
async function look(page, shoot) {
  await tab(page, 'たな')
  await page.locator('.toy:not(.away)').first().tap()
  await wait(page, 'さわる')
  await page.waitForFunction(() => document.getAnimations().length === 0)
  await shoot('item')
  const [before, turned] = [await picture(page), await swipe(page, 90).then(() => picture(page))]
  assert.notEqual(turned, before)
  await shoot('item-turned')
  await say(page, '回して見る')
  await page.waitForTimeout(3000)
  assert.notEqual(await picture(page), turned)
  await say(page, 'さわる')
  await page.waitForTimeout(1500)
}

/** いま見えている品の絵 */
const picture = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.inHand canvas')]
      .findLast((canvas) => canvas.checkVisibility({ visibilityProperty: true }))
      .toDataURL(),
  )

async function swipe(page, dx) {
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 380 }] })
  await touch('touchStart', 195)
  for (let i = 1; i <= 4; i++) await touch('touchMove', 195 + (dx * i) / 4)
  await touch('touchEnd')
  await cdp.detach()
  await page.waitForTimeout(3000)
}

/** 眺めている品の名前。持っていない人には、シークレットの名前は見えない */
async function named(page) {
  const [first, second] = (await page.locator('.question').innerText()).split(/\s*\n\s*/)
  return second ? { name: second, seen: '？？？' } : { name: first, seen: first }
}

/** 1人目が出し、2人目が応じて、両方に入れ替わったことを見せ、両方の棚に入る */
async function trade(page, other, shoot, errors) {
  // 2人目が、無料の1回で別の機械の品を手に入れる
  await other.emulateMedia({ reducedMotion: 'reduce' })
  await other.goto(URL)
  await tap(other, 'ちいさな食品サンプル')
  await tap(other, '無料コインを入れる')
  await tap(other, '取っ手をまわす')
  await tap(other, 'カプセルを取り出す')
  const mine = await named(page)
  // シークレットと定番は交換できないので、開ける前に、2人目の品を1人目の品と同じ種類にする
  const database = connect()
  const [capsule] = await database('capsules', (capsules) =>
    capsules.select('id, items(set_id)').order('created_at', { ascending: false }).limit(1),
  )
  const [same] = await database('items', (items) =>
    items.select('id').eq('set_id', capsule.items.set_id).eq('secret', mine.seen === '？？？').order('position').limit(1),
  )
  await database('capsules', (capsules) => capsules.update({ item_id: same.id }).eq('id', capsule.id))
  await say(other, 'ひねってあける')
  await wait(other, 'さわる')
  const theirs = await named(other)
  await tap(other, 'たなへ')
  await tab(other, 'こうかん')

  const row = `${theirs.name}を出して、${mine.seen}をもらう`
  async function offer(meanwhile = async () => {}) {
    await tap(page, '交換に出す')
    await reading(page, 'なにが、ほしい？')
    const foods = page.locator('.group', { hasText: 'ちいさな食品サンプル' })
    await foods.getByRole('button', { name: theirs.seen }).tap()
    await reading(page, 'これで、いい？')
    await drawn(page, '.swap .side')
    await shoot('offer')
    await page.locator('.swap .main').tap()
    await meanwhile()
    await reading(page, 'お相手を待っています')
    await drawn(page, '.side')
  }
  async function reload(of) {
    await tab(of, 'たな')
    await tab(of, 'こうかん')
  }
  await offer()
  await shoot('offered')

  // 本登録の後も、同じ交換を見せる。取り消された後に応じると、専用の言葉が出て、一覧が新しくなる
  await reload(other)
  await tap(other, row)
  await tap(other, 'とりかえる')
  await tap(other, 'Appleでサインイン')
  await other.getByText('一度だけ、本登録').waitFor({ state: 'hidden' })
  await reading(other, 'とりかえますか？')
  await tap(page, `${mine.name}と${theirs.seen}の交換を取り消す`)
  await page.getByText('お相手を待っています').waitFor({ state: 'hidden' })
  await page.getByText('取り消しました', { exact: true }).tap()
  await tap(other, 'とりかえる')
  await reading(other, 'ひと足ちがい')
  await button(other, row).waitFor({ state: 'hidden' })
  // 断られた通信は、ブラウザーのエラーに1件だけ残る
  assert.match(errors.pop(), /400/)
  await shoot('too-late', other)
  await other.getByRole('alert').tap()

  await tab(page, 'たな')
  await page.getByRole('button', { name: mine.name }).tap()
  await wait(page, 'さわる')
  // 出した返事だけが届かないときは、同じ番号で送り直す。募集は1件のまま
  await lose(page, '/offer_trade', true)
  await offer(async () => {
    await reading(page, '電波が切れました')
    await shoot('unsure')
    await tap(page, '確かめる')
  })
  assert.equal(await page.getByRole('button', { name: /の交換を取り消す/ }).count(), 1)
  await reload(other)
  await tap(other, row)
  await drawn(other, '.swap .side')
  await reading(other, '最後の1個がいなくなります。')
  await shoot('ask', other)
  await tap(other, 'とりかえる')
  await reading(other, '入れ替わりました')
  await other.waitForTimeout(1000)
  await shoot('swapped', other)
  await tap(other, 'さわってみる')
  await wait(other, 'さわる')
  assert.equal((await named(other)).name, mine.name)
  await tap(other, 'もどる')
  await tab(other, 'たな')
  const owned = (of, name) => of.locator('.toy:not(.away)').and(of.getByRole('button', { name })).waitFor()
  await owned(other, mine.name)
  await drawn(other, '.toy')
  await shoot('shelf-other', other)
  await other.close()
  await tab(page, 'たな')
  await reading(page, '入れ替わりました')
  await page.locator('.swap').getByText(theirs.name).waitFor()
  await page.waitForTimeout(1000)
  await shoot('swapped-offerer')
  await tap(page, 'もどる')
  await owned(page, theirs.name)
  await drawn(page, '.toy')
  await shoot('shelf-traded')
  await tab(page, 'まわす')
}

/** 2人が合言葉を入れ合って友だちになり、品を持つ1人目の棚を2人目が見て「ほしい」を付け、やめる */
async function friends(page, other, shoot) {
  const code = (of) => of.getByText(/^[2-9A-HJKMNP-Z]{8}$/).innerText()
  const enter = async (of, words) => {
    await of.getByLabel('もらった合言葉').fill(words)
    await tap(of, '友だちになる')
  }
  const shelf = (of) => of.getByRole('button', { name: /のたなを見る$/ })

  await other.goto(URL)
  await tab(other, 'こうかん')
  await tap(other, '友だち')
  await tap(other, 'Appleでサインイン')
  await tab(page, 'こうかん')
  await tap(page, '友だち')
  const [mine, theirs] = [await code(page), await code(other)]

  // 片方だけでは待つ
  await enter(page, `くるポンの合言葉は ${theirs} です`)
  await reading(page, '待っています')
  await shoot('friend-waiting')
  await enter(other, mine)
  await shelf(other).waitFor()
  await shoot('friends', other)
  await shelf(other).tap()
  const toy = other.getByRole('button', { name: /、ほしい$/ }).first()
  await toy.tap()
  await other.getByRole('button', { name: /、ほしい$/, pressed: true }).first().waitFor()
  await drawn(other, '.toy')
  await shoot('friend-shelf', other)
  await toy.tap()
  await tap(other, 'その他')
  await tap(other, '友だちをやめる')
  // 友だちの画面に戻ってから、一覧から消えたことを確かめる
  await other.getByLabel('もらった合言葉').waitFor()
  await shelf(other).waitFor({ state: 'hidden' })
  await other.close()
  await tap(page, 'もどる')
  await tab(page, 'まわす')
}

/** 自分の機械の名前 */
const MINE = '雨やどり商店'

/** 言葉から品を作り、機械に並べて、審査に出す。機械の番号を返す */
async function create(page, shoot, errors) {
  let asked = 0
  page.on('request', (request) => (asked += request.method() === 'POST' && request.url().endsWith('/make-item')))
  const write = async (words) => {
    await page.locator('textarea').fill(words)
    await tap(page, 'つくる')
  }
  const make = async (words) => {
    await write(words)
    await wait(page, 'さわる')
    await tap(page, '機械に入れる')
  }
  await tab(page, 'つくる')
  await tap(page, '名前はまだない　なおす')
  await page.locator('textarea').fill(MINE)
  await tap(page, 'これにする')
  await page.locator('.painted img').waitFor()
  await reading(page, '20回まで作れます')
  await choose(page, ['まるやね', '赤', '黄'])
  await chosen(page, ['まるやね', '赤', '黄'])
  await drawn(page, '.painted .photo, .shapes .photo')
  await shoot('make-start')
  await tap(page, 'コイン3枚ではじめる')
  // 始めた機械はテーマから書ける。1品ずつ作る入口は、空いた席
  await reading(page, 'どんな1台に？')
  const machine = new global.URL(page.url()).pathname.split('/').at(-1)
  await button(page, 'もどる').last().tap()
  await wait(page, 'テーマからつくる')
  await shoot('make-empty')
  await tap(page, '空いた席')
  await reading(page, 'なにを、つくる？')
  await tap(page, '言葉をまわす')
  assert.notEqual(await page.locator('textarea').inputValue(), '')
  await reading(page, 'つくると、1回分使います。')
  await shoot('make-write')

  // 同意するまで、言葉は送られない
  await write('雨やどりするポスト')
  await reading(page, 'AIに渡します')
  await shoot('make-consent')
  assert.equal(asked, 0)
  await tap(page, '同意して、つくる')
  await shoot('make-eat')
  await wait(page, 'さわる')
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState === 'finished'))
  await shoot('make-born')
  await tap(page, '機械に入れる')

  // 返事だけが届かなくても、同じ番号で送り直して、1回分で1品だけができる
  await tap(page, '空いた席')
  for (let n = 0; n < 3; n++) await lose(page, '/make-item', n === 2)
  await write('正座するたこ')
  await reading(page, '電波が、途中で切れました')
  await shoot('make-lost')
  await wait(page, 'さわる')
  await page.getByLabel('あと18回つくれます').waitFor()
  await tap(page, '機械に入れる')

  // 断られた言葉は、訳を伝えて、1回分を減らす
  await tap(page, '空いた席')
  await write('どこかで見た顔[断る]')
  await reading(page, 'のみこめませんでした')
  await page.getByLabel('あと17回つくれます').waitFor()
  assert.match(errors.pop(), /400/)
  await shoot('make-refused')
  await tap(page, 'やめる')

  await tap(page, '空いた席')
  await make('残業中の扇風機')
  await reading(page, '定番、あと1種')
  assert.equal(await page.getByRole('button', { name: '審査に出す' }).count(), 0)
  await tap(page, '空いた席')
  await make('出番待ちのラッコ')
  await tap(page, '空いた席')
  await write('湯あがりのポスト')
  await wait(page, 'さわる')
  await tap(page, '機械に入れる')
  // 並びの「×」で消す。確認を閉じれば残り、はずせば消える
  const removers = page.getByRole('button', { name: /を消す$/ })
  await removers.nth(4).waitFor()
  await removers.last().tap()
  await reading(page, 'はずしますか？')
  await shoot('make-remove')
  await tap(page, '閉じる')
  assert.equal(await removers.count(), 5)
  await removers.last().tap()
  await tap(page, 'はずす')
  await removers.nth(4).waitFor({ state: 'detached' })
  assert.equal(await removers.count(), 4)
  await tap(page, '空いた席')
  await write('湯あがりのポスト')
  await wait(page, 'さわる')
  await tap(page, 'その他')
  await tap(page, 'シークレットにする（3%）')
  await page.getByText('シークレット', { exact: true }).waitFor()
  // できた品は、直し方を書くと同じ席で直る
  await tap(page, 'ここを変える')
  await reading(page, 'いまの品が直ります。')
  await page.locator('textarea').fill('色ちがいにする')
  await shoot('make-edit')
  await tap(page, 'これで直す')
  await page.getByLabel('あと12回つくれます').waitFor()
  await wait(page, 'さわる')
  await shoot('make-edited')
  await tap(page, '機械に入れる')
  await drawn(page, '.place:not(.empty .place)')
  await shoot('make-lineup')

  await tap(page, '審査に出す')
  await reading(page, 'これで、いい？')
  await shoot('make-submit')
  await button(page, '審査に出す').last().tap()
  await reading(page, 'ただいま審査中')
  assert.equal(await removers.count(), 0)
  await shoot('make-pending')
  await tap(page, 'もどる')
  await tap(page, '収益　0円')
  await reading(page, 'あと3,000円です')
  await shoot('earnings')
  await tap(page, 'もどる')
  return machine
}

/** 形、機械の色、カプセルの色の順の、まとまりの名前。色の名前は2つのまとまりで重なる */
const LOOK = ['形', '機械の色', 'カプセルの色']
const radio = (page, group, name, checked) =>
  page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name, exact: true, checked })
const choose = async (page, names) => {
  for (const [i, name] of names.entries()) await radio(page, LOOK[i], name).tap()
}
const chosen = async (page, names) => {
  for (const [i, name] of names.entries()) await radio(page, LOOK[i], name, true).waitFor()
}

/** 手元のデータベースを、運営として読み書きする */
function connect() {
  const { API_URL, SECRET_KEY } = JSON.parse(
    execFileSync('node_modules/.bin/supabase', ['status', '-o', 'json', '--agent', 'no'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  )
  const admin = createClient(API_URL, SECRET_KEY, { auth: { persistSession: false } })
  return async (table, run) => {
    const { data, error } = await run(admin.from(table))
    if (error) throw error
    return data
  }
}

/** 運営が審査して並べ、ほかの人にコインで75回まわされて、収益を申請する */
async function review(page, shoot, machine) {
  const database = connect()
  const [{ creator_id }] = await database('sets', (sets) =>
    sets.update({ status: 'live' }).eq('id', machine).eq('status', 'pending').select('creator_id'),
  )
  const [{ id: item_id }] = await database('items', (items) => items.select('id').eq('set_id', machine).limit(1))
  const rolls = Array.from({ length: 75 }, () => ({ item_id, creator_yen: 40 }))
  await database('capsules', (capsules) => capsules.insert(rolls))

  await tab(page, 'まわす')
  await page.getByRole('button', { name: MINE }).waitFor()
  await drawn(page, '.machines button')
  await shoot('live')
  await tab(page, 'つくる')
  await reading(page, '並んでいます')
  await tap(page, '収益　3,000円')
  await page.locator('input').fill('maker@example.com')
  await shoot('payout')
  // 返事だけが届かなくても、申請は1件だけ
  for (let n = 0; n < 3; n++) await lose(page, '/request_payout', n === 2)
  await tap(page, '3,000円を申請する')
  await reading(page, 'つながったら、確かめます')
  await page.getByRole('button', { name: '確認中…', exact: true, disabled: true }).waitFor()
  await reading(page, '申請の途中です')
  await shoot('payout-unsure')
  await reading(page, '申請しました')
  await shoot('paid-out')
  const payouts = await database('payouts', (payouts) => payouts.select('yen').eq('user_id', creator_id))
  assert.deepEqual(payouts, [{ yen: 3000 }])
  await tap(page, '閉じる')
  await wait(page, '収益　0円')

  // 仕掛けが2か所の品「なると増し」を持たせて、2つ目も読み上げから押せることを確かめる
  await database('capsules', (capsules) =>
    capsules.insert({
      item_id: '00000000-0000-4000-8000-000000002005',
      owner_id: creator_id,
      opened_at: new Date().toISOString(),
    }),
  )
  await tab(page, 'たな')
  // 読み直す前の棚には、同じ名前の影があり得る。影は機械へ行くので、持っている絵になってから押す
  await page.getByRole('button', { name: /^なると増し 手元に/ }).tap()
  await wait(page, 'もうひとつ、さわる')
  // 出た時の知らせの動きが終わるまで待つ
  await page.waitForTimeout(1500)
  const rest = await picture(page)
  await say(page, 'もうひとつ、さわる')
  await page.locator('button[aria-pressed="true"]', { hasText: 'もうひとつ、さわる' }).waitFor()
  await page.waitForTimeout(1500)
  assert.notEqual(await picture(page), rest)
  await tap(page, 'もどる')
  await tab(page, 'つくる')
}

/** もう1台もコイン3枚。始まったか分からないまま戻り、もう一度始めても、3枚で1台 */
async function second(page, shoot) {
  await tap(page, 'もう1台つくる')
  await reading(page, 'コイン3枚（300円）')
  await reading(page, 'コインは戻りません')
  await reading(page, '手持ち　9枚')
  await page.locator('.painted img').waitFor()
  const first = ['みみ付き', '青緑', '紫']
  await choose(page, first)
  await drawn(page, '.painted .photo, .shapes .photo')
  await shoot('make-second')
  for (let n = 0; n < 6; n++) await lose(page, '/start_set', n === 5)
  await tap(page, 'コイン3枚ではじめる')
  await reading(page, 'つながったら、確かめます')
  await page.getByRole('button', { name: '確認中…', exact: true, disabled: true }).waitFor()
  await tap(page, 'もどる')
  await tap(page, 'もう1台つくる')
  await reading(page, 'まだ分かりません')
  await reading(page, '二重には、減りません。')
  await chosen(page, first)
  await shoot('make-second-unsure')
  await tap(page, '確かめる')
  await reading(page, 'どんな1台に？')
  await button(page, 'もどる').last().tap()

  // 始めた組で機械ができ、後から選び直して、開き直しても残る
  await tap(page, '名前と色と形')
  await chosen(page, first)
  const next = ['さんかく屋根', '黄', '水色']
  await choose(page, next)
  await drawn(page, '.painted .photo, .shapes .photo')
  await shoot('make-look')
  await tap(page, 'これにする')
  await wait(page, '名前と色と形')
  await page.reload()
  await reading(page, 'どんな1台に？')
  await button(page, 'もどる').last().tap()
  await tap(page, '名前と色と形')
  await chosen(page, next)
  await tap(page, 'もどる')
  await tap(page, 'もどる')
  await tab(page, 'まわす')
  await wait(page, 'コイン 6枚')
}

/**
 * テーマを1つ書き、個数はおまかせのまま1回押して、1台分を頼む。途中で開き直しても、品を頼んだ後に離れても、
 * 1席が失敗しても、席は重ならず、消えない
 */
async function together(page, shoot, errors) {
  await tab(page, 'つくる')
  await page.getByRole('button', { name: /名前はまだない/ }).tap()
  await reading(page, 'どんな1台に？')
  // 残りが1台分の10回に足りない機械は、テーマを書く画面を出さず、1品ずつ作る
  const database = connect()
  const machine = new global.URL(page.url()).pathname.split('/').at(-1)
  const done_at = new Date().toISOString()
  const used = Array.from({ length: 11 }, () => ({ id: crypto.randomUUID(), set_id: machine, done_at }))
  await database('makes', (makes) => makes.insert(used))
  await page.reload()
  await reading(page, 'なにを、つくる？')
  await button(page, 'もどる').last().tap()
  await page.getByLabel('あと9回つくれます').waitFor()
  assert.equal(await page.getByRole('button', { name: 'テーマからつくる' }).count(), 0)
  await shoot('theme-short')
  await database('makes', (makes) => makes.delete().eq('set_id', machine))
  await page.reload()
  await reading(page, 'どんな1台に？')
  await page.locator('textarea').fill('お風呂の7つ道具[遅い][一席混雑]')
  await shoot('theme')
  // 「あと N回」に出た数を、すべて控える
  await page.addInitScript(() => {
    window.lefts = []
    new MutationObserver(() => {
      for (const { ariaLabel } of document.querySelectorAll('[aria-label^="あと"]')) window.lefts.push(ariaLabel)
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  })
  // 品の返事は、離れるまで止めておく
  let answer
  const away = new Promise((resolve) => (answer = resolve))
  await page.route('**/make-item', async (route) => {
    await away
    await route.continue()
  })
  // 題材決めの途中で開き直しても、続きから進む
  const planned = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/plan-set'))
  await tap(page, 'まとめてつくる')
  await planned
  await page.reload()
  await reading(page, '中身を')
  await shoot('theme-planning')

  const seats = () =>
    page.locator('.seats button.seat:not(.empty)').evaluateAll((all) => all.map((one) => one.ariaLabel.trim()))
  // 品を頼んだ後に離れても作り続け、戻ると、できた分が並んでいる
  await reading(page, 'あと8品')
  await tap(page, 'もどる')
  await tab(page, 'つくる')
  await reading(page, '作っています')
  answer()
  await reading(page, 'できませんでした')
  await page.getByRole('button', { name: /名前はまだない/ }).tap()
  await reading(page, '1席、')
  assert.equal((await seats()).length, 8)
  await page.getByLabel('あと13回つくれます').waitFor()
  await drawn(page, '.place:not(.empty .place)')
  await shoot('theme-missed')
  await tap(page, 'できません')
  await reading(page, 'かみきれませんでした')
  await shoot('theme-failed')
  await tap(page, 'もう一度つくる')
  await reading(page, 'そろいました')
  await page.getByLabel('あと12回つくれます').waitFor()
  await reading(page, '定番7種')
  const made = await seats()
  assert.equal(made.length, 8)
  assert.equal(new Set(made).size, 8)
  assert.equal(made.filter((label) => label.endsWith('シークレット')).length, 1)
  await drawn(page, '.place:not(.empty .place)')
  await shoot('theme-lineup')
  // 題材が決まるまでは20回のまま。決まった後は8席分を引いた数で、増えるのは答えの無かった席の分だけ
  const lefts = await page.evaluate(() => window.lefts)
  const decided = lefts.findIndex((label) => !label.startsWith('あと20回'))
  for (const label of lefts.slice(decided)) assert.match(label, /^あと1[23]回/)
  // 開き直しで作っている途中と分かった回と、答えの無かった回だけが、ブラウザーのエラーに残る
  for (const error of errors.splice(0)) assert.match(error, /status of (409|502)/)
  await tap(page, 'もどる')
  await tab(page, 'まわす')
}

/** 6日回した人の7日目は、無料が1回多い */
async function stamped(page, shoot) {
  const database = connect()
  await page.goto(URL)
  await page.getByRole('button', { name: 'いろいろなカエル' }).waitFor()
  const id = await page.evaluate(
    () => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.endsWith('-auth-token')))).user.id,
  )
  const [{ id: item_id }] = await database('items', (items) => items.select('id').limit(1))
  const rows = [1, 2, 3, 4, 5, 6].map((ago) => {
    const at = Date.now() - ago * 86_400_000
    return {
      item_id,
      owner_id: id,
      pulled_by: id,
      created_at: new Date(at).toISOString(),
      // 日本時間の日付
      free_on: new Date(at + 9 * 3600_000).toISOString().slice(0, 10),
      free_no: 1,
    }
  })
  await database('capsules', (capsules) => capsules.insert(rows))
  const ticket = page.getByLabel('きょうの無料、あと4回。きょうは1回ふえています', { exact: true })
  // 一覧は、開き直すと取り直す
  await tab(page, 'たな')
  await tab(page, 'まわす')
  await ticket.waitFor()
  await drawn(page, '.machines button')
  await shoot('stamped', page)
  await tap(page, 'いろいろなカエル')
  await wait(page, '無料コインを入れる')
  await drawn(page, '.prizes .photo')
  await shoot('stamped-machine', page)
  await page.close()
}

async function moderation(page, shoot) {
  await tap(page, 'まちかど雑貨')
  await wait(page, 'コインを1枚入れる')
  await drawn(page, '.prizes .photo')
  assert.equal(await page.locator('.prizes img').count(), 10)
  await shoot('ten')
  await page.locator('.odds').evaluate((odds) => odds.parentElement.scrollTo(0, 1000))
  await shoot('ten-end')
  await tap(page, 'その他')
  await tap(page, 'この機械を通報')
  await reading(page, '通報を受け取りました')
  await shoot('reported')
  await tap(page, '作った人をブロック')
  await reading(page, 'もとに戻せません')
  await shoot('block')
  await tap(page, 'ブロックする')
  await wait(page, 'いろいろなカエル')
  await page.getByRole('button', { name: 'まちかど雑貨' }).waitFor({ state: 'hidden' })
  await shoot('blocked')
}

async function reduced(page, shoot) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await tap(page, 'いろいろなカエル')
  await tap(page, 'コインを1枚入れる')
  await tap(page, '取っ手をまわす')
  await wait(page, 'カプセルを取り出す')
  await shoot('reduced-drop')
  await tap(page, 'カプセルを取り出す')
  await say(page, 'ひねってあける')
  await wait(page, 'さわる')
  await shoot('reduced-open')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}

/** 文書と連絡先を開き、確認を一度閉じてから退会する。買う所と本登録の案内からも、文書を開ける */
async function about(page, shoot) {
  const link = (name) => page.getByRole('link', { name, exact: true }).tap()
  await page.goto(URL)
  await drawn(page, '.machines button')
  await page.getByRole('button', { name: /^コイン / }).tap()
  await reading(page, '上限の数え方は、利用規約へ。')
  await link('利用規約')
  await reading(page, '登録と引き継ぎ')
  await page.getByRole('button', { name: 'もどる' }).last().tap()
  await link('特定商取引法に基づく表示')
  await reading(page, '販売する物')
  await page.getByRole('button', { name: 'もどる' }).last().tap()
  await tap(page, '閉じる')
  await tap(page, 'このアプリについて')
  await wait(page, '退会')
  await shoot('about')
  for (const [title, text, name] of [
    ['利用規約', '実物は届きません', 'terms'],
    ['プライバシー', 'Anthropic', 'privacy'],
    ['特定商取引法に基づく表示', '販売価格', 'commerce'],
    ['問い合わせ先', 'メールアドレス', 'contact'],
  ]) {
    await tap(page, title)
    await reading(page, text)
    await shoot(name)
    await tap(page, 'もどる')
  }
  await tap(page, '退会')
  await reading(page, 'たなの品')
  await reading(page, '法令で定められた保存期間が過ぎたら消します。')
  await shoot('withdraw')
  await tap(page, '退会の確認へ')
  await tap(page, '閉じる')
  await tap(page, '退会の確認へ')
  await reading(page, '戻りません')
  await wait(page, '退会する')
  await shoot('confirm-withdraw')
  const fresh = page.waitForResponse(
    (response) => response.url().endsWith('/my_state') && response.request().method() === 'POST',
  )
  await tap(page, '退会する')
  const me = await (await fresh).json()
  assert.ok(me.anonymous && me.freeRolls === 10 && me.coins === 0)
  await reading(page, '退会しました。')
  // 前の人の頼み事と同意は、端末に残らない
  const kept = await page.evaluate(() => ['makes', 'once', 'words-items-and-names-to-ai'].map((key) => localStorage.getItem(key)))
  assert.deepEqual(kept, ['[]', null, null])
  await wait(page, 'コイン 0枚')
  await drawn(page, '.machines button')
  await shoot('restarted')
  await tap(page, 'コイン 0枚')
  await reading(page, '次の2つに同意して続けます')
  await link('利用規約')
  await reading(page, '実物は届きません')
  await page.getByRole('button', { name: 'もどる' }).last().tap()
  await shoot('agree')
  await tap(page, '閉じる')
  await tab(page, 'たな')
  await reading(page, 'まだ、からっぽ')
  await drawn(page, '.toy')
  await shoot('withdraw-empty')
}

/** 見えている行の絵がそろうまで待つ */
const settled = (page) =>
  page.waitForFunction(
    () => {
      const box = document.querySelector('.list').getBoundingClientRect()
      const seen = [...document.querySelectorAll('.list .machines button')].filter((button) => {
        const { top, bottom } = button.getBoundingClientRect()
        return bottom > box.top && top < box.bottom
      })
      return seen.length > 0 && seen.every((button) => button.querySelector('img')?.complete)
    },
    undefined,
    { timeout: DRAWING },
  )

/** 機械の画面から戻る。戻ると一覧の最初のページを取り直すので、その返事が画面に届くまで待つ */
async function goBack(page) {
  const answered = page.waitForResponse((response) => response.url().endsWith('/list_machines'))
  await page.getByRole('button', { name: 'もどる' }).last().tap()
  await (await answered).finished()
  await page.waitForTimeout(1000)
  await settled(page)
}

/**
 * 並んでいる機械を3000台足す。運営の機械より古くする。偶数はごはんと麺（4で割れる物はおやつも）、奇数はおもちゃ。
 * 立体を CPU で描くと絵は1枚に何十秒もかかるので、どれも同じ色と設計図にして、描く絵を1枚にする
 */
function addThousands() {
  const query = `
    with made as (
      insert into public.sets (name, color, capsule_color, shape, status, created_at)
      select 'たくさん' || n, '#193fff', '#193fff', 'box', 'live', timestamptz '2020-01-01' + n * interval '1 second'
      from generate_series(1, 3000) n
      returning id, name
    )
    insert into public.items (set_id, position, name, recipe)
    select made.id, 1, 'しな', official.recipe
    from made, (
      select recipe from public.items where set_id::text like '00000000-0000-4000-8000-%' order by id limit 1
    ) official`
  const run = (sql) => execFileSync('node_modules/.bin/supabase', ['db', 'query', sql, '--agent', 'no'], { stdio: 'pipe' })
  run(query)
  run(`
    with ours as materialized (
      select id, substr(name, 5)::int as n from public.sets where name like 'たくさん%'
    )
    insert into public.set_labels (set_id, label_id)
    select ours.id, l.id from ours
    join public.labels l on l.name = any (
      case
        when ours.n % 4 = 0 then array['ごはんと麺', 'おやつ']
        when ours.n % 2 = 0 then array['ごはんと麺']
        else array['おもちゃ']
      end
    )`)
  // 本番と同じく、表の大きさを分かった上で問い合わせを組み立てさせる
  run('analyze public.sets, public.items, public.set_labels')
}

/**
 * 24台までは、ラベルの列が無い。3000台でも、開いた直後に読むのは1ページで、描くのは画面の近くだけ。送っても、
 * ラベルをたどっても、機械を開いて戻っても、返事が遅れても、続きを読めなくても、壊れない。
 * 一覧が出るまでの時間は起動を含むので、数台の時の1.5倍以内という確認で分かるのは大きな遅れだけ。
 * 返事の速さは tests/cf/thousands.test.ts が確かめる
 */
async function thousands(browser, shoot, errors) {
  /** 新しい利用者が開いて、一覧の名前が出るまでの時間。3回の真ん中 */
  async function opening() {
    const times = []
    let page
    for (let i = 0; i < 3; i++) {
      await page?.close()
      page = await visitor(browser, errors)
      const started = Date.now()
      await page.goto(URL)
      await page.locator('.list .machines button').first().waitFor()
      times.push(Date.now() - started)
    }
    return { page, time: times.sort((a, b) => a - b)[1] }
  }
  const few = await opening()
  assert.equal(await button(few.page, 'すべて').count(), 0)
  await few.page.close()
  addThousands()
  const { page, time } = await opening()
  console.log(`一覧が出るまで: 数台 ${few.time}ミリ秒、3000台 ${time}ミリ秒`)
  assert.ok(time <= few.time * 1.5)

  // 開いた直後に絵を描くのは、見える数と前後1画面分まで
  await settled(page)
  const opened = await page.evaluate(() => {
    const box = document.querySelector('.list').getBoundingClientRect()
    const buttons = [...document.querySelectorAll('.list .machines button')]
    const near = buttons.filter((button) => !button.querySelector('[data-far]'))
    const outside = near.filter((button) => {
      const { top, bottom } = button.getBoundingClientRect()
      return bottom < box.top - box.height - 1 || top > box.bottom + box.height + 1
    })
    return { all: buttons.length, near: near.length, outside: outside.length }
  })
  assert.equal(opened.all, 24)
  assert.ok(opened.near < opened.all && opened.outside === 0, JSON.stringify(opened))
  await shoot('thousands', page)

  const list = page.locator('.list')
  const rows = page.locator('.list .machines button')
  for (let n = 0; n < 10; n++) {
    const count = await rows.count()
    await list.evaluate((list) => list.scrollTo(0, list.scrollHeight))
    await page.waitForFunction(
      (count) => document.querySelectorAll('.list .machines button').length > count,
      count,
      { timeout: DRAWING },
    )
  }
  console.log('10ページ分を送った')
  await settled(page)
  // 通り過ぎた遠い行の絵は、外れている
  assert.ok((await rows.count()) >= 240 && (await list.locator('img').count()) < 60)
  await shoot('thousands-far', page)

  // 機械を開いて戻ると、読んだ台数と送った位置が残る
  await list.evaluate((list) => list.scrollTo(0, list.scrollHeight / 2))
  await settled(page)
  const place = () => list.evaluate((list) => [list.scrollTop, list.querySelectorAll('.machines button').length])
  const before = await place()
  const shown = await rows.evaluateAll((buttons) => {
    const box = document.querySelector('.list').getBoundingClientRect()
    return buttons.findIndex((button) => {
      const { top, bottom } = button.getBoundingClientRect()
      return top >= box.top && bottom <= box.bottom
    })
  })
  await rows.nth(shown).tap()
  await wait(page, '無料コインを入れる')
  await goBack(page)
  assert.deepEqual(await place(), before)
  await shoot('thousands-back', page)

  // 大分類、小分類の順にたどると絞られる。選んである札をもう一度押すと、1つ上に戻る
  const chosen = () => page.locator('[aria-selected="true"]:not([role="tab"])').allTextContents()
  async function choose(name, expected) {
    const answered = page.waitForResponse((response) => response.url().endsWith('/list_machines'))
    await tap(page, name)
    const names = (await (await answered).json()).machines.map((machine) => machine.name)
    await page.waitForFunction(
      (names) => {
        const shown = [...document.querySelectorAll('.list .machines button')].map((button) => button.textContent)
        return JSON.stringify(shown) === JSON.stringify(names)
      },
      names,
      { timeout: DRAWING },
    )
    await settled(page)
    assert.deepEqual(await chosen(), expected)
    return names
  }
  assert.deepEqual(await chosen(), ['すべて'])
  const food = await choose('たべもの', ['たべもの'])
  assert.ok(!food.some((name) => /^たくさん\d*[13579]$/.test(name)))
  const sweets = await choose('おやつ', ['たべもの', 'おやつ'])
  assert.ok(food.includes('たくさん2998') && !sweets.includes('たくさん2998'))
  await shoot('labels-small', page)

  // 機械を開いて戻ると、選んだ札と送った位置が残る
  await list.evaluate((list) => list.scrollTo(0, 300))
  await settled(page)
  const kept = await place()
  await rows.nth(await rows.evaluateAll((buttons) => {
    const box = document.querySelector('.list').getBoundingClientRect()
    return buttons.findIndex((button) => {
      const { top, bottom } = button.getBoundingClientRect()
      return top >= box.top && bottom <= box.bottom
    })
  })).tap()
  await wait(page, '無料コインを入れる')
  await goBack(page)
  assert.deepEqual([await chosen(), await place()], [['たべもの', 'おやつ'], kept])
  await shoot('labels-back', page)

  await choose('おやつ', ['たべもの'])
  await choose('たべもの', ['すべて'])
  await choose('あそび', ['あそび'])
  await choose('すべて', ['すべて'])

  // 先に押した札の読み込みが後から終わっても、後で押した札の並びのまま
  let release
  await page.route(
    '**/my_state',
    async (route) => {
      await new Promise((resolve) => (release = resolve))
      await route.continue()
    },
    { times: 1 },
  )
  const held = page.waitForRequest('**/my_state')
  const answered = page.waitForResponse((response) => response.url().endsWith('/list_machines'))
  await tap(page, 'たべもの')
  await held
  await (await answered).finished()
  const play = await choose('あそび', ['あそび'])
  const late = page.waitForResponse((response) => response.url().endsWith('/my_state'))
  release()
  await (await late).finished()
  await page.waitForTimeout(1000)
  assert.deepEqual([await chosen(), await rows.allTextContents()], [['あそび'], play])

  // 続きを読めなかったら知らせて、少し送るとまた頼む
  await choose('すべて', ['すべて'])
  const first = await rows.count()
  await lose(page, '/list_machines', false)
  await list.evaluate((list) => list.scrollTo(0, list.scrollHeight))
  await reading(page, '電波が、どこかで詰まっています。')
  assert.equal(await rows.count(), first)
  await list.evaluate((list) => list.scrollBy(0, -40))
  await page.waitForFunction(
    (first) => document.querySelectorAll('.list .machines button').length > first,
    first,
    { timeout: DRAWING },
  )
  console.log('thousands')
}
