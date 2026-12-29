type Term = { word: string; count: number; months: number[] }

// Use complete monthly counts, even for words that never made a monthly top list.
// Annual frequency breaks ties between equally strong patterns.
export function wordStory(terms: Term[], activity: number[]) {
  if (activity.filter(Boolean).length < 3) return
  let gap: { kind: 'gap'; term: Term; from: number; to: number; gap: number } | undefined
  let steady: { kind: 'steady'; term: Term; active: number } | undefined
  let peak: { kind: 'peak'; term: Term; month: number } | undefined
  for (const term of terms) {
    const counts = term.months
    if (counts.length !== 12) continue
    let from = -1,
      active = 0
    for (const [to, n] of counts.entries()) {
      if (!n) continue
      active++
      const skipped = to - from - 1
      if (from >= 0 && skipped > (gap?.gap ?? 2) && activity.slice(from + 1, to).every(Boolean))
        gap = { kind: 'gap', term, from, to, gap: skipped }
      from = to
    }
    if (active >= 9 && active > (steady?.active ?? 0)) steady = { kind: 'steady', term, active }
    const high = Math.max(...counts)
    if (!peak && term.count >= 6 && high >= 0.75 * term.count)
      peak = { kind: 'peak', term, month: counts.indexOf(high) }
  }
  return gap ?? steady ?? peak
}
