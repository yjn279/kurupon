import type { Recipe } from '../../supabase/functions/_shared/recipe/format.ts'

/** まだ品の無い機械の窓に置く「？」 */
export const BLANK: Recipe = {
  v: 3,
  touch: 'rock',
  paint: [
    { id: 'mark', ink: 'ink', finish: 'gloss' },
    { id: 'dot', ink: 'red', finish: 'gloss' },
  ],
  groups: [],
  parts: [
    {
      k: 'tube',
      c: 'mark',
      d: [8.5, -23, 74, 0, -15, 91, 0, 3, 97, 0, 20, 88, 0, 21, 69, 0, 7, 54, 0, 1, 46, 0, 0, 33, 0],
    },
    { k: 'ball', c: 'dot', d: [21, 21, 21], p: [0, 10.5, 0] },
  ],
}
