import { execFileSync } from 'node:child_process'
import { copyFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { anthropicEnv, appleEnv, createTestPki } from './store.ts'

const supabase = (...args: string[]) => execFileSync('supabase', args, { stdio: 'inherit' })

// データを消して起動し直すと、マイグレーションが空の状態に当たる
supabase('stop', '--no-backup')

const functions = resolve('supabase/functions')
await createTestPki()
const env = Object.entries({ ...appleEnv(), ...anthropicEnv() }).map(([name, value]) => `${name}=${value}`)

// 独自の認証局を使う環境では、Edge Function の通信にもその証明書が要る。
// コンテナから読めるのは functions フォルダーの中だけなので写して渡す
if (process.env.SSL_CERT_FILE) {
  const ca = resolve(functions, '.ca.crt')
  copyFileSync(process.env.SSL_CERT_FILE, ca)
  env.push('DENO_TLS_CA_STORE=system', `SSL_CERT_FILE=${ca}`)
}
writeFileSync(resolve(functions, '.env'), env.map((line) => `${line}\n`).join(''))

supabase('start', '-x', 'studio,imgproxy,logflare,vector,supavisor,realtime,postgres-meta,mailpit')
