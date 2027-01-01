// 機械の見た目の候補。始める時はここから乱数で決め、同じ候補から選び直す
import { SHAPES, type Look, type Shape } from '../lib/model.ts'
import { MACHINE_COLORS } from './machineColors.ts'

const { red, orange, lemon, green, mint, sky, blue, purple, pink } = MACHINE_COLORS

/** 機械の色と読み上げの名前 */
export const MACHINE_PAINTS = [
  [red, '赤'],
  [orange, 'オレンジ'],
  [lemon, '黄'],
  [mint, '青緑'],
  [blue, '青'],
] as const

/** カプセルの色と読み上げの名前 */
export const CAPSULE_PAINTS = [
  [red, '赤'],
  [orange, 'オレンジ'],
  [lemon, '黄'],
  [green, '緑'],
  [sky, '水色'],
  [blue, '青'],
  [purple, '紫'],
  [pink, '桃色'],
] as const

export const SHAPE_NAMES: Record<Shape, string> = {
  box: 'しかく',
  dome: 'まるやね',
  gable: 'さんかく屋根',
  ears: 'みみ付き',
}

/** 乱数で決めた見た目。カプセルが胴に紛れないように、機械と同じ色は引かない。random は0以上1未満を返す */
export function randomLook(random: () => number = Math.random): Look {
  const pick = <Item>(items: readonly Item[]) => items[Math.floor(random() * items.length)]
  const [color] = pick(MACHINE_PAINTS)
  const [capsuleColor] = pick(CAPSULE_PAINTS.filter(([paint]) => paint !== color))
  return { color, capsuleColor, shape: pick(SHAPES) }
}
