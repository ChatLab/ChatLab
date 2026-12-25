import type { Achievement } from '@openchatlab/core'
import { catalog } from './catalog'

export function groupAwards(awards: Achievement[], year?: number) {
  const groups = new Map<string, Achievement[]>()
  for (const a of awards) {
    const item = catalog[a.id]
    if (!item || (year !== undefined && (a.year ?? new Date(a.day * 86400000).getUTCFullYear()) !== year)) continue
    const id = item[0]
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(a)
  }
  for (const list of groups.values()) list.sort((a, b) => catalog[b.id][1] - catalog[a.id][1] || b.day - a.day)
  if (!year) return [...groups.values()]
  const candidates = [...groups.values()]
  const chosen: Achievement[][] = []
  const take = (matches: (a: Achievement) => boolean) => {
    const i = candidates.findIndex(
      (group) =>
        matches(group[0]) &&
        !chosen.some((v) => v[0].person === group[0].person && v[0].day === group[0].day && !group[0].year)
    )
    if (i >= 0) chosen.push(...candidates.splice(i, 1))
  }
  take((a) => a.person < 0 && /^[HX]/.test(a.id))
  take((a) => a.person < 0 && !!a.year)
  take((a) => a.person === 0)
  take((a) => a.person === 1)
  take((a) => a.person < 0 && catalog[a.id][1] > 1)
  take((a) => a.id.startsWith('M'))
  while (chosen.length < 5 && candidates.length) {
    const n = chosen.length
    take(() => true)
    if (chosen.length === n) break
  }
  chosen.sort((a, b) => Number(a[0].person >= 0) - Number(b[0].person >= 0))
  return chosen.slice(0, 5)
}
