import type { ApiError } from '@/lib'

export const capsuleNote = 'カプセルは「たな」にもあります'
export const openingMessage = (error: ApiError) =>
  error.code === 'network' ? `電波が切れました。\n${capsuleNote}` : messages[error.code]

/** ブロックを確かめる文。語の区切りで分ける */
export const blockParts = [
  '友だちなら、',
  '友だちではなくなります。',
  '互いの募集は出ません。',
  'この人の機械と、',
  'その品の交換を隠し、',
  '自分が出したその品の',
  '募集は取り消します。',
  '手元のその品は、',
  '交換に出せなくなります。',
  'ブロックは、',
  'もとに戻せません。',
]

/** うまくいかなかったときの言葉 */
export const messages: Record<ApiError['code'], string> = {
  sign_in_cancelled: 'サインインは、またの機会に。',
  sign_in_required: 'ここから先は、サインインした人だけの秘密です。',
  free_roll_used: 'きょうの無料は、もう出ました。\nまたあした。',
  not_enough_coins: 'コインが足りません。\nポケットの底も見ましたか。',
  machine_unavailable: 'この機械は、店じまいしました。',
  not_owned: 'それは、いま手元にありません。',
  monthly_limit: '今月はここまで。',
  purchase_cancelled: '買うのをやめました。\nコインはそのままです。',
  purchase_pending: 'おうちの人の返事を待っています。\n届いたらコインが入ります。',
  purchase_invalid: '支払いを確かめられませんでした。\nコインは増えていません。',
  purchase_unconfirmed:
    'お支払いは済んでいます。\nもう一度買わなくて大丈夫です。\nつながったら、コインを受け取れます。',
  store_unavailable: 'お店が開いていません。\n少し待って、もう一度。',
  invalid_set: 'このままでは並べられません。\n中身を見直してください。',
  words_refused: 'どこかのキャラや商品、\n人が困る物は、作れません。\n1回分、使いました。',
  make_failed: 'AIから、答えが返りませんでした。\n回数は、減っていません。',
  make_limit: 'この機械で作れる回数を、使いきりました。',
  make_unusable: '別の言い方だと、できるかも。\n1回分、使いました。',
  make_running: 'まだ、作っている途中です。\n使うのは、1回分だけです。',
  trade_unavailable: 'ひと足ちがいで、\n交換は終わっていました。',
  trade_blocked: 'ブロックした人の品は、\n交換できません。',
  code_unavailable: 'その合言葉は、使えません。\n確かめて、もう一度。',
  friend_unavailable: 'もう友だちではないので、\nたなは見られません。',
  nickname_full: 'その呼び名は、いっぱいです。\n別の言葉で、どうぞ。',
  payout_too_small: '申請できるのは3,000円から。\nもう少しです。',
  session_lost: 'ログインが切れたので、\nはじめ直しました。\nAppleでサインインし直すと、\n戻ります。',
  rate_limited: 'いま混み合っています。\n1分ほど待って、もう一度。',
  network: '電波が、どこかで詰まっています。',
  unexpected: 'なにかが、引っかかりました。',
}
