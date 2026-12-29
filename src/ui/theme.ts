// 画面の見た目の値。色、余白、文字の大きさ、動きの長さはここだけで決める

export const color = {
  ground: '#ffffff',
  ink: '#121933',
  quiet: '#5f626b',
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
export const motion = { appear: 220 }
