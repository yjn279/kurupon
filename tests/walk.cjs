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
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
    const shoot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
    for (const step of [machines]) {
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
