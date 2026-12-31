import type { Feedback } from '@/ui/scene'

export type Sound =
  | Feedback
  | 'rim'
  | 'coin'
  | 'set'
  | 'strain'
  | 'last'
  | 'inside'
  | 'bounce'
  | 'roll'
  | 'creak'
  | 'click'
  | 'open'
  | 'secret'
  | 'press'
  | 'squash'

/** 音の波形を作る。硬い当たり、転がり、きしみの3つを重ねる */
function compose(kind: Sound, rate: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.ceil(rate * 1.6))
  let end = 0
  function write(at: number, duration: number, value: (t: number, p: number) => number) {
    const first = Math.round(at * rate)
    const count = Math.min(out.length - first, Math.ceil(duration * rate))
    for (let i = 0; i < count; i++) out[first + i] += value(i / rate, i / count)
    end = Math.max(end, first + count)
  }
  // 硬い当たりの雑音と、短い共鳴。高さは少しずつ下がる
  function hit(at: number, pitch: number, duration: number, level: number, grit = 0.3) {
    let noise = 0
    write(at, duration, (t, p) => {
      const a = 2 * Math.PI * pitch * t * (1 - 0.16 * p)
      noise = 0.55 * noise + 0.45 * (2 * Math.random() - 1)
      return level * Math.exp(-6 * p) * (Math.sin(a) + 0.42 * Math.sin(2.47 * a) + grit * noise * Math.exp(-12 * p))
    })
  }
  // こすれる雑音を pitch のあたりで響かせる。level は最大の強さ、shape は強さの移り変わり
  function rub(at: number, duration: number, pitch: number, level: number, shape: (p: number, t: number) => number) {
    const count = Math.ceil(duration * rate)
    const wave = new Float32Array(count)
    const turn = 1.97 * Math.cos((2 * Math.PI * pitch) / rate)
    let a = 0
    let b = 0
    let top = 0
    for (let i = 0; i < count; i++) {
      const now = turn * a - 0.97 * b + 2 * Math.random() - 1
      b = a
      a = now
      const p = i / count
      wave[i] = now * shape(p, i / rate) * Math.min(1, (1 - p) * 20, p * 20)
      top = Math.max(top, Math.abs(wave[i]))
    }
    write(at, duration, (t) => (level * wave[Math.round(t * rate)]) / top)
  }
  switch (kind) {
    case 'rim':
      hit(0, 3150, 0.05, 0.13, 0.6)
      break
    case 'coin':
      hit(0, 2310, 0.24, 0.17)
      hit(0.012, 3720, 0.17, 0.08)
      hit(0.13, 2760, 0.13, 0.1)
      hit(0.215, 1640, 0.09, 0.09)
      hit(0.29, 470, 0.11, 0.24, 1)
      break
    case 'set':
      hit(0, 940, 0.05, 0.2, 1.2)
      hit(0.055, 1420, 0.05, 0.14, 1)
      break
    case 'tick':
      hit(0, 1230, 0.036, 0.18, 1.5)
      hit(0.013, 670, 0.042, 0.12)
      break
    case 'strain':
      rub(0, 0.17, 430, 0.2, (p, t) => Math.sin(Math.PI * p) * (Math.sin(2 * Math.PI * (34 + 40 * p) * t) > 0.35 ? 1 : 0.1))
      break
    case 'last':
      hit(0, 92, 0.3, 0.22, 0.5)
      hit(0, 372, 0.19, 0.3, 1.2)
      hit(0, 1040, 0.05, 0.12, 2)
      hit(0.078, 268, 0.17, 0.24, 0.8)
      break
    case 'inside':
      rub(0, 0.46, 390, 0.12, (p, t) => (0.35 + 0.65 * Math.sin(Math.PI * p)) * (0.55 + 0.45 * Math.sin(2 * Math.PI * 17 * t)))
      hit(0.15, 342, 0.11, 0.17, 0.8)
      hit(0.33, 296, 0.11, 0.14, 0.8)
      break
    case 'thud':
      hit(0, 186, 0.16, 0.26, 1)
      hit(0.004, 455, 0.13, 0.27, 0.6)
      break
    case 'bounce':
      hit(0, 610, 0.07, 0.16, 0.8)
      hit(0.004, 910, 0.05, 0.07)
      break
    case 'roll':
      // 止まるまで、ころころの間が空いていく
      rub(0, 0.62, 760, 0.12, (p) => (1 - p) ** 1.2 * (0.3 + 0.7 * Math.abs(Math.sin(Math.PI * 7.5 * (1 - (1 - p) ** 2)))))
      break
    case 'soft':
      hit(0, 348, 0.066, 0.12)
      break
    case 'creak':
      rub(0, 0.075, 1650, 0.1, (p) => Math.sin(Math.PI * p))
      hit(0.01, 560, 0.05, 0.05)
      break
    case 'click':
      hit(0, 2580, 0.018, 0.3, 1.6)
      hit(0.021, 1540, 0.042, 0.26, 1)
      hit(0.023, 520, 0.05, 0.12)
      break
    case 'pop':
    case 'open':
      hit(0, 236, 0.13, 0.34, 1.4)
      hit(0, 760, 0.07, 0.24, 1)
      hit(0.034, 1180, 0.15, 0.2)
      break
    case 'secret':
      // 小さな鐘を3つ。少しずれた高さを重ねて、ゆっくり揺らす
      for (const [at, pitch, level] of [
        [0, 1318.5, 0.15],
        [0.11, 1975.5, 0.12],
        [0.25, 2637, 0.1],
      ])
        write(at, 1.05, (t, p) => {
          const ring = Math.sin(2 * Math.PI * pitch * t) + 0.5 * Math.sin(2 * Math.PI * pitch * 1.004 * t)
          const strike = 0.3 * Math.sin(2 * Math.PI * pitch * 2.76 * t) * Math.exp(-28 * p)
          return level * Math.min(1, t * 700) * Math.exp(-4.6 * p) * (1 - p) * (ring + strike)
        })
      break
    case 'press':
      hit(0, 820, 0.06, 0.22, 1)
      hit(0.046, 1180, 0.21, 0.15)
      break
    case 'squash':
      // ふにゃ：低くなりながら、ゆるく揺れる丸い音
      write(0, 0.2, (t, p) => {
        const a = 2 * Math.PI * (340 * t - 520 * t * t) + 0.9 * Math.sin(2 * Math.PI * 22 * t)
        return 0.24 * Math.min(1, t * 200) * (1 - p) ** 2 * (Math.sin(a) + 0.25 * Math.sin(2 * a))
      })
  }
  return out.slice(0, end)
}

// ページに1つだけ持つ。画面の部品が入れ替わっても、用意した音はそのまま使える
let context: AudioContext | undefined
let running: Promise<void> | undefined
const waves = new Map<Sound, AudioBuffer>()

/** 指の操作の中で呼ぶ。iOS では消音スイッチに従う環境音として扱う */
export function unlock() {
  if (!context) {
    const { audioSession } = navigator as Navigator & { audioSession?: { type: string } }
    if (audioSession) audioSession.type = 'ambient'
    context = new AudioContext()
  }
  running = context.resume()
}

/** after ミリ秒後に鳴らす。描くのが遅れても、音は時計どおりに鳴る。speed は高さ、level は強さの割合 */
export function play(kind: Sound, after = 0, { speed = 1, level = 1 } = {}) {
  const audio = context
  if (!audio) return
  const due = performance.now() + after
  const start = () => {
    const wait = due - performance.now()
    // 音の用意が間に合わなかった分は、まとめて鳴らさずに捨てる
    if (wait < -80) return
    let wave = waves.get(kind)
    if (!wave) {
      const data = compose(kind, audio.sampleRate)
      wave = audio.createBuffer(1, data.length, audio.sampleRate)
      wave.copyToChannel(data, 0)
      waves.set(kind, wave)
    }
    const source = audio.createBufferSource()
    const volume = audio.createGain()
    source.buffer = wave
    source.playbackRate.value = speed
    volume.gain.value = level
    source.connect(volume).connect(audio.destination)
    source.start(audio.currentTime + Math.max(0, wait) / 1000)
  }
  // 動いていればその場で予約する。後に続く描画に待たされない
  if (audio.state === 'running') start()
  else void running!.then(start)
}
