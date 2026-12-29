import { createClient } from 'npm:@supabase/supabase-js@2.121.0'
import { requireEnv } from './env.ts'

const env = requireEnv('SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY')

/** サーバーだけの関数と利用者の管理に使う */
export const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

// 確認用の Web 版はブラウザーから呼ぶ
export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
}
