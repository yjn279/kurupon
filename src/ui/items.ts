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

/** 交換でもらう側の品。「ほしい」の印を添える */
export const wished = (item: Item, sub = ''): SceneItem => ({ ...toScene(item, sub), wanted: item.wanted })

/** 交換で出す品、もらう品、もらった後の品に添える言葉 */
export const giving = (item: Item) => toScene(item, `手元に${item.owned}個`)
export const getting = (item: Item) => wished(item, item.owned ? `手元に${item.owned}個` : 'はじめまして')
export const got = (item: Item) => toScene(item, item.owned > 1 ? `これで${item.owned}個目` : 'はじめまして')

/** 最後の1個を出すときに、強く伝える言葉 */
export const farewell = (item: Item) => (item.owned === 1 ? '成立すると、手元から\n最後の1個がいなくなります。' : undefined)
