import { getDefaultConfig } from 'expo/metro-config'
import { join } from 'node:path'

const config = getDefaultConfig(import.meta.dirname)

// APP_STANDIN=1 は、iPhone の通しの試験のために、端末の機能だけを代役に差し替える
if (process.env.APP_STANDIN === '1') {
  const lib = join(import.meta.dirname, 'src/lib')
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    const found = context.resolveRequest(context, moduleName, platform)
    return found.type === 'sourceFile' && found.filePath === join(lib, 'platform.ts')
      ? { ...found, filePath: join(lib, 'platform.standin.ts') }
      : found
  }
}

export default config
