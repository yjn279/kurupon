// Web 版をスマホの大きさで操作して、画面の画像を残す。ブラウザーのエラーが1件でもあれば失敗する。
// npm run server、npm run store、npm run demo、npx expo start --web の後に実行する
const assert = require('node:assert/strict')
const { mkdirSync } = require('node:fs')
const { join } = require('node:path')
const { chromium } = require('playwright')

const URL = 'http://localhost:8081'
/** 画像の置き場所。npm run walk -- <場所> で変えられる */
const shots = process.argv[2] ?? 'dist/walk'
/** この環境では立体を CPU で描くので、長く待つ */
const DRAWING = 300_000

async function machines(page, shoot) {
  await page.goto(URL)
  const names = ['いろいろなカエル', 'ちいさな食品サンプル', '押したくなるボタン', 'なつかしの遊び', 'コップのお客さん']
  for (const name of ['まちかど雑貨', ...names]) await page.getByRole('button', { name }).waitFor()
  const drawn = () => {
    const buttons = [...document.querySelectorAll('.machines button')]
    return buttons.every((button) => button.querySelector('img')?.complete) && document.getAnimations().length === 0
  }
  await page.waitForFunction(drawn, undefined, { timeout: DRAWING })
  await shoot('machines')
}

async function main() {
  mkdirSync(shots, { recursive: true })
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    })
    page.setDefaultTimeout(DRAWING)
    const errors = []
    let before = true
    page.on('response', async (response) => {
      if (before && response.url().endsWith('/list_machines') && (await response.text()).includes('おうさまの休日'))
        errors.push('シークレットの名前')
      if (response.url().endsWith('/open_capsule')) before = false
    })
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
    const shoot = async (name) => {
      await page.screenshot({ path: join(shots, `${name}.png`) })
      console.log('撮影', name)
    }
    for (const step of [machines, byHand, shop, resume, moderation, reduced]) {
      await step(page, shoot)
      console.log(step.name)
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
const reading = (page, words) => page.getByText(words, { exact: false }).first().waitFor({ timeout: DRAWING })

async function byHand(page, shoot) {
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, x, y) =>
    cdp.send('Input.dispatchTouchEvent', {
      type: 'touch' + type,
      touchPoints: type === 'End' ? [] : [{ x, y }],
    })
  const arc = async (from, to) => {
    for (let i = 0; i <= 8; i++) {
      const a = from + ((to - from) * i) / 8
      await touch(i ? 'Move' : 'Start', 109 + 36 * Math.cos(a), 302 + 36 * Math.sin(a))
    }
    await touch('End')
  }
  await tap(page, 'いろいろなカエル')
  await wait(page, '無料コインを入れる')
  assert.equal(await page.locator('.prizes img').count(), 7)
  await reading(page, '約16.17%')
  await reading(page, 'シークレット　3%')
  assert.doesNotMatch(await page.locator('body').innerText(), /おうさまの休日/)
  await shoot('machine')
  await touch('Start', 324, 280)
  await touch('Move', 250, 294)
  await shoot('coin')
  await touch('Move', 190, 302)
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
  await arc(0, -Math.PI / 2)
  assert.equal(await page.evaluate(() => window.bumps.length), 0)
  await arc(0, Math.PI)
  await wait(page, '取っ手をまわす')
  await shoot('half')
  const first = await page.evaluate(() => window.bumps.length)
  assert.ok(first >= 2)
  await arc(Math.PI, 2 * Math.PI)
  await wait(page, 'カプセルを取り出す')
  const ticks = await page.evaluate(() => window.bumps.filter(([ms]) => ms === 45).length)
  assert.ok(ticks > first)
  console.log('取っ手の振動', ticks)
  await shoot('dropped')
  await page.touchscreen.tap(160, 374)
  await wait(page, 'ひねってあける')
  await shoot('capsule')
  await touch('Start', 246, 357)
  await touch('Move', 200, 348)
  await shoot('twist')
  await touch('Move', 144, 338)
  await touch('End')
  await wait(page, 'さわる')
  await page.waitForFunction(() => document.getAnimations().length === 0, undefined, { timeout: DRAWING })
  await shoot('prize')
  await touch('Start', 204, 380)
  await touch('Move', 278, 365)
  await touch('End')
  await page.waitForTimeout(650)
  await shoot('turned')
  await tap(page, 'さわる')
  await wait(page, 'さわる')
}

async function shop(page, shoot) {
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
  await page.evaluate(() => {
    localStorage.setItem('web-store', 'pending')
    const send = window.fetch
    window.fetch = function (input, ...args) {
      if (String(input).endsWith('/start_purchase')) {
        window.fetch = send
        return Promise.reject(new TypeError('通信切れ'))
      }
      return send.call(window, input, ...args)
    }
  })
  await tap(page, ten)
  await reading(page, '電波が')
  await shoot('network')
  await tap(page, ten)
  await reading(page, 'おうちの人の返事')
  await reading(page, '今月はあと9,000円')
  await shoot('pending')
  await page.evaluate(() => localStorage.removeItem('web-store'))
  await tap(page, ten)
  await reading(page, '手持ち　10枚')
  await shoot('bought')
  await tap(page, '閉じる')
  await wait(page, 'コイン 10枚')
  await wait(page, 'コインを1枚入れる')
  await shoot('paid')
  await tap(page, 'コインを1枚入れる')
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
  await reading(page, 'あけてないカプセル')
  await shoot('unopened')
  await tap(page, 'いろいろなカエル をあける')
  await tap(page, 'ひねってあける')
  await wait(page, 'さわる')
  await tap(page, 'たなへ')
  await reading(page, '×')
  await shoot('shelf')
  await tap(page, '閉じる')
  await tap(page, 'もどる')
  await tap(page, 'コイン 9枚')
  await page.evaluate(() => localStorage.setItem('web-store', 'pending'))
  for (let n = 7; n >= 0; n--) {
    await tap(page, '10枚　1,000円')
    await reading(page, '今月はあと' + (n * 1000).toLocaleString('ja-JP') + '円')
  }
  await page.evaluate(() => localStorage.removeItem('web-store'))
  await tap(page, '閉じる')
  await tap(page, 'コイン 9枚')
  await reading(page, '今月はここまで')
  await shoot('limit')
  await tap(page, '閉じる')
}

async function moderation(page, shoot) {
  await tap(page, 'まちかど雑貨')
  await wait(page, 'コインを1枚入れる')
  assert.equal(await page.locator('.prizes img').count(), 10)
  await shoot('ten')
  await page.locator('.main').scrollIntoViewIfNeeded()
  await shoot('ten-steps')
  await tap(page, 'その他')
  await tap(page, 'この機械を通報')
  await reading(page, '通報を受け取りました')
  await shoot('reported')
  await tap(page, '作った人をブロック')
  await reading(page, '取り消せません')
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
  await tap(page, 'ひねってあける')
  await wait(page, 'さわる')
  await shoot('reduced-open')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
}
