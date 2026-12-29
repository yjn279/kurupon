export function requireEnv<Name extends string>(...names: Name[]): Record<Name, string> {
  const missing = names.filter((name) => !Deno.env.get(name)?.trim())
  if (missing.length > 0) throw new Error(`設定が足りません: ${missing.join(', ')}`)
  return Object.fromEntries(names.map((name) => [name, Deno.env.get(name)!])) as Record<Name, string>
}
