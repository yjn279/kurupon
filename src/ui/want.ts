import { useRef } from 'react'
import { type ApiError, setWant } from '@/lib'

/** 「ほしい」を押した所をすぐ変え、押した順に届ける。届かなければ戻して知らせる */
export function useWant(mark: (itemId: string, wanted: boolean) => void, onError: (error: ApiError) => void) {
  const queue = useRef(Promise.resolve())
  return async (itemId: string, wanted: boolean) => {
    mark(itemId, wanted)
    queue.current = queue.current
      .then(() => setWant(itemId, wanted))
      .catch((error: ApiError) => {
        mark(itemId, !wanted)
        onError(error)
      })
  }
}
