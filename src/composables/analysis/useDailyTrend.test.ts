import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useDailyTrend } from './useDailyTrend'

test('a single sticker stays on its actual day across long ranges and type changes', () => {
  const days = Array.from({ length: 60 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 11, index + 1)).toISOString().slice(0, 10),
    messageCount: index === 1 ? 3 : 2,
    textCount: 1,
    imageCount: 1,
    emojiCount: index === 1 ? 1 : 0,
    characterCount: 8,
  }))
  const { dailyChartData, metric } = useDailyTrend(days)
  assert.deepEqual(
    dailyChartData.value.values,
    days.map((d) => d.messageCount)
  )
  metric.value = 'emojiCount'
  assert.equal(dailyChartData.value.labels[1], '2025/12/02')
  assert.deepEqual(
    dailyChartData.value.values,
    days.map((d) => d.emojiCount)
  )
})
