import { getDefaultConfig } from 'expo/metro-config'
import { basename, join } from 'node:path'

const config = getDefaultConfig(import.meta.dirname)

// 見本版は、サーバーと端末の機能を呼ぶファイルを src/lib/demo の同じ名前のファイルに差し替える。
// 名前の解決で差し替えるので、片方の版の処理は、もう片方のまとめに入らない。
// 見本版の Web 版は無い。iPhone 版も立体の絵を Web 向けにまとめるので、Web の端末の代役が要る所で止める
if (process.env.APP_VARIANT === 'demo') {
  const lib = join(import.meta.dirname, 'src/lib')
  const swapped = ['api.ts', 'platform.ts', 'operator.ts'].map((file) => join(lib, file))
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    const found = context.resolveRequest(context, moduleName, platform)
    if (found.filePath === join(lib, 'platform.web.ts')) throw new Error('見本版（APP_VARIANT=demo）は iPhone だけです')
    if (found.type !== 'sourceFile' || !swapped.includes(found.filePath)) return found
    return { ...found, filePath: join(lib, 'demo', basename(found.filePath)) }
  }
}

export default config
