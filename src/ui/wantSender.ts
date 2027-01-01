/**
 * 「ほしい」を押した所をすぐ変え、品ごとに1つずつ、最後に押した値まで届ける。
 * 送れなければ、画面を最後に送れた値へ戻す
 */
export function wantSender<Failure>(
  send: (itemId: string, wanted: boolean) => Promise<unknown>,
  mark: (itemId: string, wanted: boolean) => void,
  onError: (error: Failure) => void,
) {
  /** 送っている品の、最後に押した値 */
  const asked = new Map<string, boolean>()
  return async (itemId: string, wanted: boolean) => {
    mark(itemId, wanted)
    const sending = asked.has(itemId)
    asked.set(itemId, wanted)
    if (sending) return
    // 押すと付け外しが入れ替わるので、送る前のサーバーの値は逆
    let saved = !wanted
    try {
      while (asked.get(itemId) !== saved) {
        const next = asked.get(itemId)!
        await send(itemId, next)
        saved = next
      }
    } catch (error) {
      onError(error as Failure)
    } finally {
      asked.delete(itemId)
      mark(itemId, saved)
    }
  }
}
