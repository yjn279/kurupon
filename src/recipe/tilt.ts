// 端末の傾きから、手に取った品の姿を決める

/** 重力の向き。端末の右、上、手前が正 */
export type Gravity = { x: number; y: number; z: number }
/** 持ち始めからの傾き。左右と前後を -1〜1 で表し、0 が持ち始め */
export type Tilt = { x: number; y: number }
/** 画面の側から、手に取った品へ端末の動きを伝える呼び出し */
export type TiltHandle = {
  [key: string]: (...args: any[]) => void
  tilt: (x: number, y: number) => void
  /** 傾きが読める端末だと知らせる */
  sensing: () => void
  /** 端末を振った */
  shake: () => void
}

export const LEVEL: Tilt = { x: 0, y: 0 }

/** この角度（ラジアン）で、傾きがいちばん大きくなる */
const FULL = (25 * Math.PI) / 180
/** これより小さい傾きは、持ち始めと同じとみなす */
const STILL = 0.04
/** 目に見える変化とみなす、傾きの差 */
const STEP = 0.03
/** 品の向きが傾く角度の上限（度） */
const TURN = 8
/** 揺れる部分に渡す、動きの値の上限 */
const SWAY = 0.4

/** 重力を除いた左右の加速度がこれ以上なら、勢いよく動いた（m/s²） */
const JOLT = 8
/** この間に逆向きの勢いが来れば、1往復の続き。右左右のように3回つながれば、振った（ミリ秒） */
const RETURN = 300
/** 逆向きの勢いは、前の向きが始まってからこれより後に数える。手で振れない速さの揺れは、ぶつけた時の響き */
const SWING = 70
/** 振った後、次を数えない間（ミリ秒） */
const REST = 600

const clamp = (value: number) => Math.max(-1, Math.min(1, value))

/** 左右の傾きと、前後の起き具合の角度 */
const angles = ({ x, y, z }: Gravity) => [Math.atan2(x, Math.hypot(y, z)), Math.atan2(z, -y)]

export function tiltFrom(now: Gravity, start: Gravity): Tilt {
  const from = angles(start)
  const [x, y] = angles(now).map((angle, i) => {
    const turned = angle - from[i]
    const value = clamp(Math.atan2(Math.sin(turned), Math.cos(turned)) / FULL)
    return Math.abs(value) < STILL ? 0 : value
  })
  return { x, y }
}

/** 前に伝えた傾きから、描き直すほど変わったか。持ち始めへ戻った時は、差が小さくても伝える */
export const tilted = (from: Tilt, to: Tilt) =>
  (['x', 'y'] as const).some((axis) => Math.abs(to[axis] - from[axis]) >= STEP || (to[axis] === 0 && from[axis] !== 0))

/** 傾きの分をずらした、揺れる部分の動きの値。描く範囲として調べた -0.4〜1 を超えない */
export const swayed = (value: number, sway: number) => Math.max(-SWAY, Math.min(1, value + sway))

/** 傾きに応じた、品の向きに足す角度と、揺れる部分の動きの値 */
export const leanOf = ({ x, y }: Tilt) => ({ yaw: 0 - x * TURN, pitch: y * TURN, sway: clamp(x + y) * SWAY })

/**
 * 重力と、重力を含む加速度を順に受け取り、端末を左右に振った時に真を返す。at は読み取った時刻（ミリ秒）。
 * 横へ1回動かして止めるだけでは、勢いが2回しか出ないので、振ったとみなさない
 */
export function shaker() {
  /** いま向いている勢い。since はその向きの始まり、at は最後の読み取り */
  let jolt = { way: 0, since: -Infinity, at: -Infinity, count: 0 }
  let rested = -Infinity
  return (gravity: Gravity, acceleration: Gravity, at: number) => {
    // 値が0のままの読み取りは、まだ届いていない
    if (![gravity, acceleration].every(({ x, y, z }) => x || y || z)) return false
    const moved = acceleration.x - gravity.x
    if (Math.abs(moved) < JOLT || at < rested) return false
    const way = Math.sign(moved)
    const late = at - jolt.at >= RETURN
    if (way === jolt.way && !late) {
      jolt.at = at
      return false
    }
    const count = late || at - jolt.since < SWING ? 1 : jolt.count + 1
    jolt = { way, since: at, at, count }
    if (count < 3) return false
    jolt.count = 0
    rested = at + REST
    return true
  }
}
