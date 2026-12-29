import type { Item } from '@/lib'
import type { SceneItem } from './scene'

/** 品を、並べて描く形にする。持っていないシークレットは影のまま */
export const toScene = (item: Item, sub = ''): SceneItem => ({
  id: item.id,
  recipe: item.recipe,
  silhouette: item.name === null,
  label: item.name ?? '？？？',
  sub,
})

/** 交換で出す品と、もらう品に添える言葉 */
export const giving = (item: Item) => toScene(item, item.owned === 1 ? 'これが最後の1個' : `手元に${item.owned}個`)
export const getting = (item: Item) => toScene(item, item.owned ? `手元に${item.owned}個` : 'はじめまして')
