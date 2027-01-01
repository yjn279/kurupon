// 無料の回数の表。本番用（tests/roll.test.ts）と見本版（tests/free.test.ts）が、同じ答えを返すことを確かめる

/** 回した記録1件。ago はきょうから何日前か。pay が無ければ無料の回 */
type Pull = { ago: number; time?: string; pay?: 'coin' }

/** freeRolls と stamps は、pulls を回した後の、きょうのあと回数とたまった日数 */
export type Case = { name: string; pulls: Pull[]; freeRolls: number; stamps: number }

const on = (...days: number[]): Pull[] => days.map((ago) => ({ ago }))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** 毎日回して来た人の、1日目から15日目まで。きょう回す前の答え */
const daily = [10, 5, 5, 3, 3, 3, 4, 1, 1, 1, 1, 1, 1, 2, 1].map((freeRolls, past) => ({
  name: `毎日来て${past + 1}日目`,
  pulls: on(...range(1, past)),
  freeRolls,
  stamps: [0, 1, 2, 3, 4, 5, 7, 0, 1, 2, 3, 4, 5, 7, 0][past],
}))

export const CASES: Case[] = [
  ...daily,

  // 間があいても数え直さず、たまった日数は減らない
  { name: '1日目だけ。きょうは10日目', pulls: on(9), freeRolls: 1, stamps: 1 },
  { name: '2日目に来ない3日目', pulls: on(2), freeRolls: 5, stamps: 1 },
  { name: '1日目だけ。きょうは4日目', pulls: on(3), freeRolls: 3, stamps: 1 },
  { name: '1日目だけ。きょうは7日目', pulls: on(6), freeRolls: 3, stamps: 1 },
  { name: '1日目だけ。きょうは8日目', pulls: on(7), freeRolls: 1, stamps: 1 },
  { name: '6日。間があいている', pulls: on(30, 21, 14, 9, 5, 2), freeRolls: 2, stamps: 7 },
  { name: '13日。間があいている', pulls: on(...range(1, 13).map((n) => n * 3)), freeRolls: 2, stamps: 7 },

  // 回した日には、コインで回した日も入る。使わなかった回は持ち越さない
  { name: '1日目はコインだけ。きょうは2日目', pulls: [{ ago: 1, pay: 'coin' }], freeRolls: 5, stamps: 1 },
  { name: '1日目に1回だけ。きょうは2日目', pulls: on(1), freeRolls: 5, stamps: 1 },

  // きょう回した後
  { name: '1日目に1回回した', pulls: on(0), freeRolls: 9, stamps: 1 },
  { name: '1日目に10回回した', pulls: on(...range(1, 10).map(() => 0)), freeRolls: 0, stamps: 1 },
  { name: '1日目にコインで回した', pulls: [{ ago: 0, pay: 'coin' }], freeRolls: 10, stamps: 1 },
  { name: '2日目に1回回した', pulls: on(1, 0), freeRolls: 4, stamps: 2 },
  { name: '7日目に1回回した', pulls: on(...range(0, 6)), freeRolls: 3, stamps: 7 },
  { name: '8日目に回した', pulls: on(...range(0, 7)), freeRolls: 0, stamps: 1 },
  // 匿名の記録を引き継ぐと、きょう使った数が回数を超えることがある
  { name: '4日目に使った数が回数を超える', pulls: on(3, 0, 0, 0, 0), freeRolls: 0, stamps: 2 },

  // 日付の変わり目は日本の時刻の0時
  {
    name: '前の日の終わりと、きょうの始まりは別の日',
    pulls: [
      { ago: 1, time: '23:59:59' },
      { ago: 0, time: '00:00:00' },
    ],
    freeRolls: 4,
    stamps: 2,
  },
  {
    name: '同じ日の始まりと終わりは、1日に数える',
    pulls: [
      { ago: 1, time: '00:00:00' },
      { ago: 1, time: '23:59:59' },
    ],
    freeRolls: 5,
    stamps: 1,
  },
]

/** today（日本の日付）から見た、回した記録。freeNo は、その日の何回目の無料か */
export function records(today: string, pulls: Pull[]) {
  const used = new Map<string, number>()
  return pulls.map(({ ago, time = '12:00:00', pay }) => {
    const date = new Date(Date.parse(today) - ago * 86_400_000).toISOString().slice(0, 10)
    const freeOn = pay ? null : date
    if (freeOn) used.set(date, (used.get(date) ?? 0) + 1)
    return { createdAt: `${date}T${time}+09:00`, freeOn, freeNo: freeOn ? used.get(date)! : null }
  })
}
