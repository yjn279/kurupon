import { getDefaultConfig } from 'expo/metro-config'
import { join } from 'node:path'

const config = getDefaultConfig(import.meta.dirname)

// 見本版は、サーバーと端末の機能を呼ぶファイルを src/lib/demo の同じ名前のファイルに差し替える。
// APP_STANDIN=1 は、iPhone の通しの試験のために、端末の機能だけを代役に差し替える。
// 名前の解決で差し替えるので、片方の版の処理は、もう片方のまとめに入らない。
// 見本版の Web 版は無い。iPhone 版も立体の絵を Web 向けにまとめるので、Web の端末の代役が要る所で止める
const demo = process.env.APP_VARIANT === 'demo'
const swapped = demo
  ? { 'api.ts': 'demo/api.ts', 'platform.ts': 'demo/platform.ts', 'operator.ts': 'demo/operator.ts' }
  : process.env.APP_STANDIN === '1'
    ? { 'platform.ts': 'platform.standin.ts' }
    : undefined
if (swapped) {
  const lib = join(import.meta.dirname, 'src/lib')
  const files = new Map(Object.entries(swapped).map(([from, to]) => [join(lib, from), join(lib, to)]))
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    const found = context.resolveRequest(context, moduleName, platform)
    if (demo && found.filePath === join(lib, 'platform.web.ts'))
      throw new Error('見本版（APP_VARIANT=demo）は iPhone だけです')
    const to = found.type === 'sourceFile' && files.get(found.filePath)
    return to ? { ...found, filePath: to } : found
  }
}

export default config
