// 端末の傾きから、手に取った品の姿を決める

/** 重力の向き。端末の右、上、手前が正 */
export type Gravity = { x: number; y: number; z: number }
/** 持ち始めからの傾き。左右と前後を -1〜1 で表し、0 が持ち始め */
export type Tilt = { x: number; y: number }
/** 画面の側から、手に取った品へ傾きを伝える呼び出し */
export type TiltHandle = { [key: string]: (...args: any[]) => void; tilt: (x: number, y: number) => void }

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
