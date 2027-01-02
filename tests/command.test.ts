// コマンドから作る：README の鍵の SQL と、コマンドで作成から審査に出すまで
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { aiRequests, anonymousUser, call, giveCoins, registeredUser, server, sql, tokenHash } from './helpers.ts'

const section = readFileSync('README.md', 'utf8').split('\n## 運営の手順\n')[1].split('\n## ')[0]
const statements = [...section.matchAll(/```sql\n([\s\S]*?)```/g)].flatMap((match) => match[1].split(';'))

/** README の鍵の SQL を流し、返った行を返す */
function keyRows(marker: string, key: string, userId = '') {
  const [statement, ...others] = statements.filter((text) => text.includes(marker))
  assert.ok(statement && !others.length, `「${marker}」を含む文は1つ`)
  return sql(statement.replace('<鍵の SHA-256>', tokenHash(key)).replace('<利用者の番号>', userId))
}

const newKey = () => randomBytes(32).toString('hex')

test('README の鍵の SQL は、本登録の利用者にだけ行を足し、消せる', async () => {
  const key = newKey()
  const anonymous = await anonymousUser()
  assert.deepEqual(await keyRows('insert into sessions', key, anonymous.id), [])
  const owner = await registeredUser()
  assert.deepEqual(await keyRows('insert into sessions', key, owner.id), [{ user_id: owner.id }])
  assert.deepEqual(await keyRows('delete from sessions', key), [{ user_id: owner.id }])
  // アプリのトークンは残る
  assert.equal((await call(owner, 'my_state')).anonymous, false)
})

test('コマンドで、テーマから作り、続きを作り、直して、審査に出す', async () => {
  const owner = await registeredUser()
  await giveCoins(owner, 3)
  const key = newKey()
  await keyRows('insert into sessions', key, owner.id)

  const machine = (used: string, ...args: string[]) =>
    new Promise<{ code: number; output: string }>((resolve) => {
      const env = { ...process.env, EXPO_PUBLIC_SERVER_URL: String(server.url), MACHINE_KEY: used }
      execFile(process.execPath, ['scripts/machine.ts', ...args], { env }, (error, stdout, stderr) => {
        const output = stdout + stderr
        assert.ok(!used || !output.includes(used), '鍵が出力に出ない')
        resolve({ code: error ? Number(error.code) : 0, output })
      })
    })
  const run = async (...args: string[]) => {
    const { code, output } = await machine(key, ...args)
    assert.equal(code, 0, output)
    return output
  }
  const count = async () => (await sql('SELECT id FROM users')).length
  const machines = () => sql<{ id: string; status: string }>('SELECT id, status FROM sets WHERE creator_id = ?', owner.id)
  const items = () =>
    sql<{ id: string }>('SELECT i.id FROM items i JOIN sets s ON s.id = i.set_id WHERE s.creator_id = ?', owner.id)

  // 鍵が無い、違う、匿名の鍵は失敗し、利用者も機械も増えない
  const anonymous = await anonymousUser()
  const users = await count()
  for (const [used, message] of [['', /MACHINE_KEY/], [newKey(), /失敗 session_lost/], [anonymous.token, /失敗 sign_in_required/]] as const) {
    const { code, output } = await machine(used, 'create', 'お風呂')
    assert.equal(code, 1)
    assert.match(output, message)
  }
  assert.equal(await count(), users)
  assert.deepEqual(await machines(), [])

  const theme = ['お風呂[一席混雑]', '--standard', '5', '--secrets', '0']
  const stopped = await machine(key, 'create', ...theme)
  assert.equal(stopped.code, 1)
  assert.match(stopped.output, /失敗 make_failed/)
  const [{ id }] = await machines()
  assert.equal((await items()).length, 4)

  const asked = (await aiRequests()).length
  await run('create', ...theme, '--machine', id)
  assert.equal((await aiRequests()).length, asked + 1)
  assert.equal((await items()).length, 5)
  assert.equal((await machines()).length, 1)
  assert.equal((await call(owner, 'my_state')).coins, 0)

  // 大きすぎる写真は、送る前に失敗する
  const photo = join(tmpdir(), `${randomBytes(8).toString('hex')}.jpg`)
  writeFileSync(photo, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(750_000)]))
  const sent = (await aiRequests()).length
  assert.match((await machine(key, 'add', id, '正座するタコ', '--photo', photo)).output, /750000 バイトまでの JPEG/)
  assert.equal((await aiRequests()).length, sent)
  writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff]))
  await run('add', id, '正座するタコ', '--photo', photo)
  assert.equal((await aiRequests()).at(-1).messages[0].content[0].type, 'image')
  rmSync(photo)
  const [item] = await items()
  await run('edit', item.id, 'ふたが開くようにする')
  await run('remove', item.id)
  assert.match(await run('submit', id), new RegExp(`機械 ${id} .* pending`))
  assert.match(await run('list'), /品 /)
  assert.deepEqual(await machines(), [{ id, status: 'pending' }])
  assert.equal((await items()).length, 5)
})
