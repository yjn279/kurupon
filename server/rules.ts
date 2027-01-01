// Workers の型も読み込みも使わない計算。試験も同じ関数を使う

/** 日本の日付（2027-01-01）。SQL の date(日時, '+9 hours') と同じ */
export const jstDate = (at: string) => new Date(Date.parse(at) + 9 * 3_600_000).toISOString().slice(0, 10)

type Drawn = { secret: boolean }

const counts = (items: Drawn[]) => {
  const secrets = items.filter(({ secret }) => secret).length
  return { secrets, standards: items.length - secrets }
}

/** 品ごとの割合。シークレットは各3%、残りを定番で等分する */
export function rates(items: Drawn[]) {
  const { secrets, standards } = counts(items)
  return items.map(({ secret }) => (secret ? 0.03 : (100 - 3 * secrets) / (100 * standards)))
}

/** rates の割合で1つ選ぶ。定番の数を掛けた整数で比べるので、端数で外れない。random は 0以上1未満 */
export function draw<Item extends Drawn>(items: Item[], random = Math.random()): Item {
  const { secrets, standards } = counts(items)
  if (!standards) throw new Error('定番の品が無い機械は抽選できません')
  const total = 100 * standards
  let left = Math.min(Math.floor(random * total), total - 1)
  return items.find(({ secret }) => (left -= secret ? 3 * standards : 100 - 3 * secrets) < 0)!
}
