// 画面の見た目の値。色、余白、文字の大きさ、動きの長さはここだけで決める

export const color = {
  ground: '#f1f2f6',
  white: '#ffffff',
  ink: '#121933',
  quiet: '#5f626b',
  shade: '#12193355',
  /** 下に浮かぶ1枚で、ガラスに重ねる白 */
  veil: '#ffffffcc',
  line: '#dcdde1',
  /** 押す所 */
  press: '#193fff',
  onPress: '#ffffff',
  /** 無料の印と、「ほしい」のハート */
  free: '#ff2145',
  /** 元に戻せない削除のボタンだけに使う */
  erase: '#d9143a',
}

export const space = { side: 20, small: 8, medium: 12, large: 24 }

export const size = {
  /** 画面のいちばん大きい言葉 */
  title: 26,
  reveal: 32,
  screen: 18,
  odds: 14,
  /** 名前のしるしの横の文字、コインの枚数 */
  brand: 24,
  body: 17,
  machine: 15,
  note: 13,
  /** 押す帯の高さ */
  button: 56,
  /** 下の移動の高さのめやす。知らせを、その上に置く */
  tabBar: 62,
}

/** 動きの長さ（ミリ秒） */
export const motion = {
  appear: 220,
  quick: 90,
  /** 入れる：手元から投入口へ、縁で止まる、沈む、中へ落ちて取っ手が動かせるようになる */
  carry: 300,
  rim: 120,
  sink: 90,
  settle: 420,
  /** まわす：段の途中で離すと手前へ戻る、タップで回す軽い11段、重い最後の段 */
  notch: 120,
  turn: 1000,
  heavy: 480,
  /** 落ちる：見えない所を転がる、受け口へ落ちる、1度目と2度目にはねている間、落ち始めから止まるまで */
  inside: 460,
  fall: 140,
  bounce: 152,
  hop: 100,
  drop: 780,
  /** 視点が操作する所へ寄る。矢印が誘う1回と、その回数。窓の中の当たりの音をあける間 */
  view: 400,
  nudge: 1200,
  nudges: 3,
  knock: 180,
  /** 取り出す */
  take: 420,
  /** ひねる */
  twist: 470,
  /** ため：カチッのあとの間、こわばり1回、開く直前の静けさ */
  click: 110,
  strain: 205,
  hush: 180,
  hushSecret: 325,
  /** 開く：上下が離れる、品がすき間の奥に見えてから飛び出すまで、品がふくらむ、名前が出る、シークレットに色が付く */
  split: 300,
  peek: 100,
  reveal: 410,
  name: 300,
  color: 420,
  /** 触る：揺れる、跳ねる。着地でつぶれて戻る。押し込む、押した所が戻る */
  touch: 540,
  land: 190,
  press: 90,
  rise: 160,
  /** 回す：指を離した後に勢いが約3分の1になるまで */
  coast: 320,
  /** 交換で、行き違う */
  swap: 720,
  /** 言葉から作る：1文字が口へ飛ぶ、全部の文字が飛び始めるまで、口の開け閉め、かむ、かむ合間、出てくる前の身ぶるい、一拍 */
  letter: 440,
  letters: 760,
  jaw: 200,
  bite: 680,
  rest: 1100,
  shiver: 640,
  still: 260,
}

/** 並べる絵。できるまでは、置き場所に床の影だけを出す */
export const photoCss = `
body { margin:0 }
@keyframes appear { from { opacity:0 } }
.photo { display:block; position:relative; aspect-ratio:1; margin:0 auto }
.photo img { display:block; width:100%; animation:appear ${motion.appear}ms }
.photo svg.heart { position:absolute; inset:0 auto auto 0; width:22px; height:22px; fill:${color.white}; stroke:${color.quiet}; stroke-width:2; stroke-linejoin:round; overflow:visible }
.photo svg.heart.on { fill:${color.free}; stroke:${color.free} }
.photo:not(:has(img))::before { content:''; position:absolute; inset:auto 12% 6%; height:18%; background:radial-gradient(closest-side, ${color.shade}, transparent) }
@media (prefers-reduced-motion) { .photo, .photo img { transition:none !important; animation:none !important } }
`

export const stageCss = `
${photoCss}
.play { width:100%; min-width:0; font-family: -apple-system, system-ui, sans-serif; color:${color.ink}; text-align:center; font-weight:600; overflow-y:auto; overscroll-behavior:contain; -webkit-user-select:none; user-select:none; -webkit-text-size-adjust:100% }
.play * { box-sizing:border-box; flex-shrink:0; text-wrap:balance; overflow-wrap:anywhere }
.play section { min-height:100%; display:flex; flex-direction:column; align-items:center; max-width:480px; margin:auto }
.play button { border:0; font:inherit; color:${color.press}; background:none; padding:${space.small}px; min-height:44px; min-width:44px; font-size:${size.body}px; font-weight:700; -webkit-tap-highlight-color:transparent; cursor:pointer }
.play button:active { opacity:.76 }
.play button.main { min-height:${size.button}px; border-radius:${size.button / 2}px; color:${color.onPress}; background:${color.press}; margin-top:${space.small}px; width:calc(100% - ${space.side * 2}px) }
.play button:disabled { cursor:default }
.play button:disabled:active { opacity:1 }
/* 返事や用意を待つ間 */
.play button.wait { opacity:.76 }
.play button.main.wait { opacity:1; color:${color.ink}; background:${color.line} }
/* DOM コンポーネントの #root は横並びなので、いちばん外の要素に幅が無いと、中の文字の幅まで縮む */
.stage { position:relative; width:100%; overflow:hidden }
/* 言葉とボタンを下に固定し、上だけを送る */
.play.column { display:flex; flex-direction:column; overflow:hidden }
.play .scroll { flex:1 1 0; width:100%; min-height:0; overflow:hidden auto; overscroll-behavior:contain }
.play .foot { width:100%; max-width:480px; margin:0 auto; padding-top:${space.small}px; background:${color.ground} }
.play .dot { display:inline-block; height:.62em; width:.62em; border-radius:50%; background:${color.free}; margin-right:.4em }
.play canvas, .play svg { display:block; position:absolute; width:100%; height:100%; inset:0; pointer-events:none }
.play .grasp { position:absolute; touch-action:none; cursor:grab; -webkit-touch-callout:none }
.play .grasp:active { cursor:grabbing }
`
