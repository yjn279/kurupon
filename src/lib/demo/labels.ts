// 見本版のラベル。決まりは supabase/migrations と同じで、AI の代わりに言葉の決まりで付ける
import seed from './demo-seed.json' with { type: 'json' }

/** 大分類（parent が null）と小分類。並びがラベルの順。words は小分類を当てる言葉 */
export const LABELS: { id: number; parent: number | null; name: string; words?: string[] }[] = seed.labels

/**
 * 機械のラベルの番号。運営の機械は種データに書いた物。ほかは、機械の名前、品名、作る時の言葉のうち、
 * 小分類の言葉を含む物を数え、多い順（同数はラベルの順）に3つまで。当たる言葉が無ければ付けない
 */
export function labelsOf(set: {
  name: string
  labels?: number[]
  items: { name: string; words: string | null }[]
}): number[] {
  if (set.labels) return set.labels
  const texts = [set.name, ...set.items.flatMap(({ name, words }) => [name, words ?? ''])]
  return LABELS.map(({ id, words = [] }) => ({
    id,
    hits: texts.filter((text) => words.some((word) => text.includes(word))).length,
  }))
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3)
    .map(({ id }) => id)
}
