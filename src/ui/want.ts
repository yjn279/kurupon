import { useState } from 'react'
import { type ApiError, setWant } from '@/lib'
import { wantSender } from './wantSender'

/** 画面の「ほしい」。届かなければ戻して知らせる */
export function useWant(mark: (itemId: string, wanted: boolean) => void, onError: (error: ApiError) => void) {
  const [want] = useState(() => wantSender(setWant, mark, onError))
  return want
}
