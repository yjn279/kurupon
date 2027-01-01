const CODES = [
  'sign_in_cancelled',
  'sign_in_required',
  'free_roll_used',
  'not_enough_coins',
  'machine_unavailable',
  'not_owned',
  'monthly_limit',
  'purchase_cancelled',
  'purchase_pending',
  'purchase_invalid',
  'purchase_unconfirmed',
  'store_unavailable',
  'invalid_set',
  'words_refused',
  'make_failed',
  'make_unusable',
  'make_limit',
  'make_running',
  'trade_unavailable',
  'trade_blocked',
  'nickname_full',
  'code_unavailable',
  'friend_unavailable',
  'payout_too_small',
  'session_lost',
  'rate_limited',
  'network',
  'unexpected',
] as const

type Code = (typeof CODES)[number]

export class ApiError extends Error {
  readonly code: Code

  constructor(code: Code, options?: ErrorOptions) {
    super(code, options)
    this.name = 'ApiError'
    this.code = code
  }
}

/** サーバーが返すエラーの名前を ApiError にする。知らない名前は unexpected */
export const serverError = (name: unknown, cause: unknown) =>
  new ApiError(CODES.find((code) => code === name) ?? 'unexpected', { cause })

/** 返事が届かなかった失敗。サーバーでは済んでいることがある */
export const replyLost = ({ code }: ApiError) => code === 'network' || code === 'unexpected'
