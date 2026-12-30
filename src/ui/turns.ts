import { newId } from '@/lib'

/** コインを入れた1回。id は、送り直しても同じ1回と分かる番号で、出るカプセルの番号になる */
export type Turn = { id: string; machineId: string; pay: 'free' | 'coin' }

/** 結果がまだ分からない回。画面を離れても残し、戻ったら同じ番号で送り直す */
let turns: Turn[] = []

export function startTurn(machineId: string, pay: Turn['pay']) {
  const turn = { id: newId(), machineId, pay }
  turns.push(turn)
  return turn
}
export const unsettledTurn = (machineId: string) => turns.find((turn) => turn.machineId === machineId)
export function endTurn(id: string) {
  turns = turns.filter((turn) => turn.id !== id)
}
export function forgetTurns() {
  turns = []
}
