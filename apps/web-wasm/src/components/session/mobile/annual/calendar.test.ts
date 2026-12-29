import assert from 'node:assert/strict'
import { it } from 'node:test'
import dayjs from 'dayjs'
import { calendarHighlight, calendarTimeline, busiestWeek, compareHours } from './calendar'

it('keeps the featured volume in the first mutual year even when later years have no new dates', () => {
  const activity = [
    { date: '2022-03-01', messageCount: 7 },
    { date: '2024-02-29', messageCount: 18 },
    { date: '2025-03-01', messageCount: 126 },
  ]
  const prior = calendarTimeline(['2022-03-01', '2024-02-29'], activity)
  assert.equal(prior.latest, '2022-03-01')
  assert.equal(prior.leap, '2024-02-29')
  assert.deepEqual(
    prior.layers.map((l) => l.year),
    [2022, 2024, 2025]
  )
  assert.equal(prior.layers[prior.target].counts[prior.focus], 7)
  assert.equal(prior.layers[2].counts[prior.focus], 126)
  assert.equal(prior.count, 1)
  assert.equal(prior.added, 0)
  const now = calendarTimeline(
    ['2022-03-01', '2024-02-29', '2025-12-31'],
    [...activity, { date: '2025-12-31', messageCount: 42 }]
  )
  assert.equal(now.latest, '2025-12-31')
  assert.equal(now.layers[now.target].counts[now.focus], 42)
  assert.equal(now.count, 2)
  assert.equal(now.added, 1)
})

it('can feature February 29 without counting it as an ordinary day', () => {
  const only = calendarTimeline(
    ['2020-02-29'],
    [
      { date: '2020-02-29', messageCount: 5 },
      { date: '2024-02-29', messageCount: 17 },
    ]
  )
  assert.equal(only.latest, '2020-02-29')
  assert.equal(only.count, 0)
  assert.equal(only.layers[only.target].counts[only.focus], 5)
})

function days(first: string, counts: number[]) {
  return counts.map((messageCount, i) => ({ date: dayjs(first).add(i, 'day').format('YYYY-MM-DD'), messageCount }))
}

it('stamps the first day the selected year reaches ten thousand messages', () => {
  const stamp = (counts: number[]) => calendarHighlight(days('2024-02-28', counts), []).tenThousand
  assert.equal(stamp([9999]), undefined)
  assert.equal(stamp([1]), undefined)
  assert.equal(stamp([9999, 1]), '2024-02-29')
  assert.equal(stamp([10002, 11000]), '2024-02-28')
})

it('distinguishes a lit leap day from a full month of two-way conversation', () => {
  const february = days('2024-02-01', Array(29).fill(2))
  const left = days('2024-02-01', Array(29).fill(1))
  const full = calendarHighlight(february, left)
  assert.equal(full.highlight?.kind, 'month')
  assert.equal(full.highlight?.end, '2024-02-29')
  const oneSided = calendarHighlight(february, left.slice(0, -1))
  assert.equal(oneSided.highlight?.kind, 'run')
  assert.equal(oneSided.longest, 29)
  const gap = calendarHighlight(
    february.filter((_, index) => index !== 10),
    left
  )
  assert.equal(gap.longest, 18)
  assert.equal(gap.highlight?.start, '2024-02-12')
})

it('only recognizes a steady fortnight when all 14 dates are mutual and within the daily tolerance', () => {
  const totals = days('2026-03-25', Array(7).fill([36, 44]).flat())
  const left = days('2026-03-25', Array(14).fill(1))
  assert.equal(calendarHighlight(totals, left).highlight?.kind, 'steady')
  assert.equal(calendarHighlight(totals, left.slice(1)).highlight?.kind, 'run')
  totals[3].messageCount++
  assert.equal(calendarHighlight(totals, left).highlight?.kind, 'run')
})

it('keeps empty dates in a rolling week across months, and leaves sparse or single-day peaks to the day story', () => {
  const daily = [Array(28).fill(0).concat(10, 12, 0), [9, 10, 11, 13, 1]]
  const week = busiestWeek(daily)
  assert.deepEqual(week?.start, { month: 0, day: 29 })
  assert.deepEqual(week?.end, { month: 1, day: 4 })
  assert.deepEqual(week?.counts, [10, 12, 0, 9, 10, 11, 13])
  assert.equal(week?.total, 65)
  assert.equal(busiestWeek([[1, 0, 0, 1, 0, 0, 1]]), undefined)
  assert.equal(busiestWeek([[1, 1, 2, 100, 2, 1, 1]]), undefined)
  assert.equal(busiestWeek([[0, 0, 0, 1, 1, 1, 1]]), undefined)
})

it('uses weekday-hour cells for each peak and avoids comparing a single weekend or a tied peak', () => {
  const dates = days('2024-01-01', Array(21).fill(1))
  const heatmap: Array<[number, number, number]> = [
    [22, 0, 8],
    [22, 2, 9],
    [10, 2, 7],
    [14, 4, 13],
    [15, 5, 8],
    [15, 6, 5],
  ]
  const [work, weekend] = compareHours(dates, heatmap)!
  assert.deepEqual([work.peak.hour, work.peak.messageCount, work.total], [22, 17, 37])
  assert.deepEqual([weekend.peak.hour, weekend.total], [15, 13])
  assert.equal(compareHours(dates.slice(0, 7), heatmap), undefined)
  assert.equal(compareHours(dates, [...heatmap, [9, 6, 13]]), undefined)
  assert.equal(compareHours(dates, [...heatmap, [22, 6, 14]]), undefined)
})
