import type { Feedback } from '@/ui/scene'

type Sound = Feedback | 'coin' | 'roll' | 'secret' | 'press'

/** 指が触れた後だけ音を用意する。iOS では消音スイッチに従う環境音として扱う */
export function createSound() {
  let context: AudioContext | undefined
  function unlock() {
    if (!context) {
      const { audioSession } = navigator as Navigator & { audioSession?: { type: string } }
      if (audioSession) audioSession.type = 'ambient'
      context = new AudioContext()
    }
    if (context.state !== 'running') return context.resume()
  }
  function play(kind: Sound) {
    const audio = context
    if (!audio || audio.state === 'closed') return
    // 硬い当たりの雑音と、樹脂の短い共鳴。周波数を少しずつ下げる
    function hit(at: number, frequency: number, duration: number, level: number, grit = 0.3) {
      const rate = audio!.sampleRate
      const buffer = audio!.createBuffer(1, Math.ceil(rate * duration), rate)
      const data = buffer.getChannelData(0)
      let noise = 0
      for (let i = 0; i < data.length; i++) {
        const t = i / rate,
          p = t / duration
        const a = 2 * Math.PI * frequency * t * (1 - 0.16 * p)
        noise = 0.55 * noise + 0.45 * (2 * Math.random() - 1)
        data[i] =
          level * Math.exp(-6 * p) * (Math.sin(a) + 0.42 * Math.sin(2.47 * a) + grit * noise * Math.exp(-12 * p))
      }
      const source = audio!.createBufferSource()
      source.buffer = buffer
      source.connect(audio!.destination)
      source.start(audio!.currentTime + at)
    }
    switch (kind) {
      case 'coin':
        hit(0, 1480, 0.11, 0.14)
        hit(0.047, 2300, 0.21, 0.12)
        hit(0.119, 510, 0.085, 0.16, 1)
        break
      case 'tick':
        hit(0, 1230, 0.036, 0.18, 1.5)
        hit(0.013, 670, 0.042, 0.12)
        break
      case 'roll':
        for (let i = 0; i < 12; i++) hit(i * 0.029, 260 + i * 9, 0.044, 0.04 * (1 - i / 16), 2)
        break
      case 'thud':
        hit(0, 178, 0.16, 0.32, 1)
        hit(0.008, 423, 0.108, 0.14)
        hit(0.117, 240, 0.084, 0.11)
        break
      case 'pop':
      case 'secret':
        hit(0, 510, 0.052, 0.15, 1)
        hit(0.024, 804, 0.135, 0.17)
        hit(0.044, 1280, 0.13, 0.09)
        if (kind === 'secret') hit(0.105, 2240, 0.31, 0.07)
        break
      case 'press':
        hit(0, 820, 0.06, 0.22, 1)
        hit(0.046, 1180, 0.21, 0.15)
        break
      case 'soft':
        hit(0, 348, 0.066, 0.12)
    }
  }
  return { unlock, play, close: () => context?.close() }
}
