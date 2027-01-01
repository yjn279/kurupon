// 依頼の引数の形の確かめ。形が違えば invalid_request
import { ApiError } from './errors.ts'

export const invalid = () => new ApiError('invalid_request')

/** null でも配列でもないオブジェクト */
export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

/** UUID の形の番号。小文字にそろえる */
export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
    throw invalid()
  return value.toLowerCase()
}

export function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw invalid()
  return value
}
