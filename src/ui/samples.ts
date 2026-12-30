// 書き出しの例。どの組み合わせでも、くすっとして、どこかのキャラクターや商品に似ない言葉だけを置く
const WHO = [
  '正座する',
  '反省中の',
  '湯あがりの',
  '残業中の',
  '人見知りの',
  '肩こりの',
  '猫舌の',
  '雨やどりする',
  '筋肉痛の',
  '道にまよった',
  '出番待ちの',
  '寝ちがえた',
]
const WHAT = [
  'タコ',
  '掃除機',
  '信号機',
  'サボテン',
  '電柱',
  '炊飯器',
  '消火器',
  'ハシビロコウ',
  'おにぎり',
  '招き猫',
  'やかん',
  'アルパカ',
]

const any = (list: string[]) => list[Math.floor(Math.random() * list.length)]

/** 言葉を1組引く。前と同じ物は出さない */
export function drawWords(last: string): string {
  const words = any(WHO) + any(WHAT)
  return words === last ? drawWords(last) : words
}
