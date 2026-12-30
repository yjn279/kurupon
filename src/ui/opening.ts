import { useEffect, useState } from 'react'
import { openCapsule, type ApiError, type Item } from '@/lib'
import { arrive } from './arrival'
import { got } from './items'
import { endTurn } from './turns'

/** カプセルを開ける。返す値は、そのまま3Dの部品へ渡す */
export function useOpening(id: string | undefined, setError: (error?: ApiError) => void) {
  const [item, setItem] = useState<Item | null>(null)
  const [failures, setFailures] = useState(0)
  useEffect(() => setItem(null), [id])
  return {
    item: item && got(item),
    secret: item?.secret,
    failures,
    onTwisted: async () => {
      setError(undefined)
      try {
        const opened = await openCapsule(id!)
        arrive(opened.id)
        // 結果を待つ間に、棚から先に開けた回
        endTurn(id!)
        setItem(opened)
      } catch (e) {
        setError(e as ApiError)
        setFailures((count) => count + 1)
      }
    },
  }
}
