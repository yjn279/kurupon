// 外から呼べる関数は、ここに書いた物だけ。表やサーバーだけの処理には、入口が無い
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anonymousUser, post } from './helpers.ts'

// サーバーの型（SqlStorage）は、アプリ側の型の確認に持ち込まない
const path: string = '../../server/rpc/index.ts'
const { rpc } = await import(path)

const OPEN = [
  'accept_trade', 'add_friend', 'block_creator', 'block_friend', 'cancel_purchase', 'cancel_trade', 'friend_shelf',
  'get_machine', 'list_capsules', 'list_friends', 'list_machines', 'list_trades', 'my_machines', 'my_profile',
  'my_state', 'offer_trade', 'open_capsule', 'remove_friend', 'remove_item', 'report_machine', 'request_payout',
  'roll', 'save_set', 'see_trade', 'set_nickname', 'set_want', 'start_purchase', 'start_set', 'submit_set',
]

test('呼べる関数は一覧と一致する', () => assert.deepEqual(Object.keys(rpc).sort(), OPEN))

test('表、サーバーだけの処理、一覧に無い名前は、呼べない', async () => {
  const { token } = await anonymousUser()
  const closed = [
    'sets', 'users', 'grants', 'daily_numbers', 'coin_balance', 'confirm_purchase', 'refund_purchase',
    'delete_account_data', 'adopt_anonymous', 'begin_make', 'finish_make', 'draw_item', 'constructor',
  ]
  for (const name of closed)
    assert.deepEqual(await post(`/rpc/${name}`, { token }), { status: 404, data: { error: 'not_found' } }, name)
})
