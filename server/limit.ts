// 匿名の開始の回数の制限。依頼は全部が1個の Object を通るので、そのメモリで数えれば厳密になる。IP は保存しない
import { ApiError } from './errors.ts'

const PERIOD = 60_000

/** 数える単位。IPv6 は1つの回線が /64 の番地を持つので、先頭の4組にまとめる */
function line(ip: string) {
  if (!ip.includes(':')) return ip
  // URL を通すと、小文字で先頭の0が無い16進にそろう
  const [head, tail = ''] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split('::')
  const [left, right] = [head, tail].map((part) => part.split(':').filter(Boolean))
  return [...left, ...Array(8 - left.length - right.length).fill('0'), ...right].slice(0, 4).join(':')
}

/**
 * 回線ごとに直近60秒の開始を数え、limit 回を超えたら rate_limited。counts は回線ごとの数。
 * 数えた1回は60秒後のタイマーで引き、0になった回線は消す。このタイマーが残る間、Object は休止せず、数を忘れない
 */
export function countStart(counts: Map<string, number>, ip: string, limit: number) {
  const key = line(ip)
  const count = counts.get(key) ?? 0
  if (count >= limit) throw new ApiError('rate_limited', 429)
  counts.set(key, count + 1)
  setTimeout(() => {
    const left = counts.get(key)! - 1
    if (left) counts.set(key, left)
    else counts.delete(key)
  }, PERIOD)
}
