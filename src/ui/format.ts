export const yen = (value: number) => value.toLocaleString('ja-JP') + '円'

/** 割合の見せ方。割り切れないときは「約」を付ける */
export function percent(rate: number) {
  const exact = rate * 100
  const rounded = Number(exact.toFixed(2))
  return (Math.abs(exact - rounded) > 1e-8 ? '約' : '') + rounded + '%'
}
