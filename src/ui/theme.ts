// 画面の見た目の値。色、余白、文字の大きさ、動きの長さはここだけで決める

export const color = {
  ground: '#ffffff',
  ink: '#121933',
  quiet: '#5f626b',
  shade: '#12193355',
  line: '#dcdde1',
  /** 押す所 */
  press: '#193fff',
  onPress: '#ffffff',
  /** 無料の印 */
  free: '#ff2145',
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
  tabBar: 62,
}

/** 動きの長さ（ミリ秒） */
export const motion = {
  appear: 220,
  insert: 360,
  turn: 1240,
  drop: 860,
  twist: 470,
  hold: 260,
  split: 280,
  reveal: 410,
  touch: 540,
  press: 160,
  coast: 460,
  swap: 720,
  quick: 90,
}

export const stageCss = `
body { margin:0 }
.play { width:100%; min-width:0; font-family: -apple-system, system-ui, sans-serif; color:${color.ink}; text-align:center; font-weight:700; overflow-y:auto; overscroll-behavior:contain; -webkit-user-select:none; user-select:none; -webkit-text-size-adjust:100% }
.play * { box-sizing:border-box; flex-shrink:0; text-wrap:balance; overflow-wrap:anywhere }
.play section { min-height:100%; display:flex; flex-direction:column; align-items:center; max-width:480px; margin:auto }
.play button { border:0; font:inherit; color:${color.press}; background:none; padding:${space.small}px; min-height:44px; min-width:44px; font-size:${size.body}px; font-weight:800; -webkit-tap-highlight-color:transparent; cursor:pointer }
.play button:active { opacity:.76 }
.play button.main { min-height:${size.button}px; border-radius:${size.button / 2}px; color:${color.onPress}; background:${color.press}; margin-top:${space.small}px; width:calc(100% - ${space.side * 2}px) }
.play button:disabled { opacity:.6; cursor:default }
.play .dot { display:inline-block; height:.62em; width:.62em; border-radius:50%; background:${color.free}; margin-right:.4em }
.play canvas, .play svg { display:block; position:absolute; width:100%; height:100%; inset:0; pointer-events:none }
.play .grasp { position:absolute; touch-action:none; cursor:grab; -webkit-touch-callout:none }
.play .grasp:active { cursor:grabbing }
`
