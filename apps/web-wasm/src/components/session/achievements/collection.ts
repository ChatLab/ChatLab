import type { Achievement } from '@openchatlab/core'
import { catalog } from './catalog'

const categories = {
  milestones: 'G01 G02 G03 G04 G05 G06 G07 G31 C103 C108 C110'.split(' '),
  persona:
    'G13 G14 G15 G17 P007 P008 P009 P010 P011 P012 P013 P014 P015 P019 P022 P025 P026 P027 P029 P030 P031 P032 P034 P035 P036 P037 P038 P039 P040 P042 P063 P065 P068 P077 P113 P254'.split(
      ' '
    ),
  memes:
    'G44 P119 P135 P136 P138 P139 P142 P144 P150 P243 P244 P245 P246 P247 P248 P249 P250 P251 P252 P255 H091'.split(
      ' '
    ),
  partners:
    'C066 C071 C073 C111 C117 C157 C158 C160 M012 M014 M016 M019 M020 G25 M022 M030 M084 M091 M111 M156 M157 M158'.split(
      ' '
    ),
  rhythm: 'C048 C049 C051 C052 P054 P055 P057 P061 P062 P253 H026'.split(' '),
  scenes: 'C056 C057 P058 P140 M023 M024 M025 M050 M155 H015 H023 H032 H040 H071 H075'.split(' '),
  annual:
    'I001 I002 I003 I004 I005 I006 I007 I009 I010 I012 I013 I014 I015 I018 Y001 Y003 Y005 Y008 Y009 Y010 Y011 G32 I029 I030 I031 I032'.split(
      ' '
    ),
}
const approvedGroups = new Set(Object.values(categories).flat())

export function categorizeAwards(groups: Achievement[][]) {
  return Object.entries(categories)
    .map(([key, ids]) => ({
      key,
      groups: groups.filter((group) => ids.includes(catalog[group[0].id][0])),
    }))
    .filter((section) => section.groups.length)
}

export function groupAwards(awards: Achievement[], year?: number) {
  const groups = new Map<string, Achievement[]>()
  for (const a of awards) {
    const item = catalog[a.id]
    if (
      !item ||
      !approvedGroups.has(item[0]) ||
      (year !== undefined && (a.year ?? new Date(a.day * 86400000).getUTCFullYear()) !== year)
    )
      continue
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
