import dayjs from 'dayjs'
import type { TimeDistribution } from '@openchatlab/core'
import type { DailyActivity } from '@/types/analysis'

type Activity = Pick<DailyActivity, 'date' | 'messageCount'>

// Twelve rows keep the same date aligned even across leap years.
export function calendarTimeline(dates: string[], days: Activity[]) {
  const slot = (date: string) => (Number(date.slice(5, 7)) - 1) * 31 + Number(date.slice(8)) - 1
  const byYear = new Map<number, number[]>()
  for (const { date, messageCount } of days) {
    const year = Number(date.slice(0, 4))
    if (!byYear.has(year)) byYear.set(year, Array<number>(12 * 31).fill(0))
    byYear.get(year)![slot(date)] = messageCount
  }
  // Journey supplies only first mutual dates, in chronological order.
  const leap = dates.find((d) => d.endsWith('-02-29'))
  const ordinary = dates.filter((d) => d !== leap)
  const latest = ordinary.at(-1) ?? dates[0]
  const layers = Array.from(byYear, ([year, counts]) => ({ year, counts }))
  const target = layers.findIndex(({ year }) => year === Number(latest.slice(0, 4)))
  const added = ordinary.filter((d) => Number(d.slice(0, 4)) === layers.at(-1)!.year).length
  return { layers, latest, target, focus: slot(latest), count: ordinary.length, added, leap }
}

export function compareHours(days: Activity[], heatmap: TimeDistribution['heatmap']) {
  const weeks = [new Set<number>(), new Set<number>()]
  for (const day of days) {
    const date = dayjs(day.date)
    const weekday = (date.day() + 6) % 7
    weeks[Number(weekday >= 5)].add(date.subtract(weekday, 'day').valueOf())
  }
  if (weeks.some((group) => group.size < 3)) return

  const groups = weeks.map((_, i) => {
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, messageCount: 0 }))
    let total = 0
    for (const [hour, weekday, count] of heatmap) {
      if (Number(weekday >= 5) !== i) continue
      hours[hour].messageCount += count
      total += count
    }
    const peak = hours.reduce((a, b) => (a.messageCount >= b.messageCount ? a : b))
    return { hours, peak, total }
  })
  if (groups[0].peak.hour === groups[1].peak.hour) return
  if (groups.some(({ hours, peak }) => hours.some((h) => h !== peak && h.messageCount === peak.messageCount))) return
  return groups
}

export function calendarHighlight(days: Activity[], left: Activity[]) {
  const byDate = new Map(left.map((d) => [d.date, d.messageCount]))
  let longest = 0,
    streak = 0,
    mutual = 0
  let run, fullMonth, steady, tenThousand
  let messages = 0
  for (const [i, day] of days.entries()) {
    messages += day.messageCount
    if (messages >= 10000) tenThousand ??= day.date
    const date = dayjs(day.date)
    if (!i || date.diff(days[i - 1].date, 'day') !== 1) streak = mutual = 0
    streak++
    if (streak > longest) {
      longest = streak
      if (streak > 1) run = { kind: 'run' as const, start: days[i + 1 - streak].date, end: day.date }
    }
    // With exactly two speakers, the remainder comes from the other speaker.
    const n = byDate.get(day.date) ?? 0
    mutual = n > 0 && n < day.messageCount ? mutual + 1 : 0
    if (date.date() === date.daysInMonth() && mutual >= date.date()) {
      fullMonth ??= { kind: 'month' as const, start: days[i + 1 - date.date()].date, end: day.date }
    }
    if (!steady && mutual >= 14) {
      const counts = days.slice(i - 13, i + 1).map((d) => d.messageCount)
      const sum = counts.reduce((total, value) => total + value, 0)
      if (counts.every((n) => n >= 30 && 10 * Math.abs(n * 14 - sum) <= sum)) {
        steady = {
          kind: 'steady' as const,
          start: days[i - 13].date,
          end: day.date,
          min: Math.min(...counts),
          max: Math.max(...counts),
        }
      }
    }
  }
  return { longest, highlight: fullMonth ?? steady ?? run, tenThousand }
}

export function busiestWeek(months: number[][]) {
  const days = months.flatMap((daily, month) => daily.map((count, i) => ({ date: { month, day: i + 1 }, count })))
  const first = days.findIndex((d) => d.count)
  const last = days.findLastIndex((d) => d.count)
  if (last - first < 6) return
  let start = first,
    total = 0,
    sum = 0
  for (let i = first; i <= last; i++) {
    sum += days[i].count
    if (i >= first + 7) sum -= days[i - 7].count
    if (i >= first + 6 && sum > total) {
      start = i - 6
      total = sum
    }
  }
  const counts = days.slice(start, start + 7).map((d) => d.count)
  if (counts.filter(Boolean).length < 4 || Math.max(...counts) * 2 > total) return
  return { start: days[start].date, end: days[start + 6].date, counts, total }
}
