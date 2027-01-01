// 秘密の値は wrangler secret put で入れる。wrangler.json に無いので、型はここに書く
declare global {
  interface Env {
    APPLE_TEAM_ID?: string
    APPLE_KEY_ID?: string
    APPLE_PRIVATE_KEY?: string
    ANTHROPIC_API_KEY?: string
    OPERATOR_KEY?: string
  }
}

/** 設定と秘密の値。足りなければ、その名前を書いて失敗する */
export function requireEnv<Name extends keyof Env & string>(env: Env, ...names: Name[]): Record<Name, string> {
  const missing = names.filter((name) => !String(env[name] ?? '').trim())
  if (missing.length > 0) throw new Error(`設定が足りません: ${missing.join(', ')}`)
  return Object.fromEntries(names.map((name) => [name, env[name] as string])) as Record<Name, string>
}
