import assert from 'node:assert/strict'
import { it } from 'node:test'
import dayjs from 'dayjs'
import type { AnnualReport } from '../useAnnualReport'
import { storyPlan } from './storyPlan'

const startTs = dayjs('2026-05-23T13:00:00').unix()
const chat = {
  activeDays: 2,
  total: 29,
  months: [{ month: 4, count: 29 }],
  words: [],
  voices: [{}, {}],
  pair: [{}, {}],
  segments: 2,
  weekend: 29,
  media: { kind: 'mix' },
  peakHour: { messageCount: 29 },
  peakDay: { date: '2026-05-23' },
  peakDays: ['2026-05-23'],
  mutualMornings: [],
  mutualNights: [],
  lateDays: [],
  conversation: { startTs, endTs: startTs + 420 },
} as unknown as AnnualReport

it('keeps the calendar and skips one-off comparisons for a few messages in a single hour', () => {
  const data = { ...chat, activeDays: 1, segments: 0, media: undefined }
  assert.deepEqual(storyPlan(data, true), ['cover', 'meeting', 'overview'])
})

it('puts related statistics and the busiest week and day in a single reading order', () => {
  const data = {
    ...chat,
    activeDays: 45,
    months: [3, 4].map((month) => ({ ...chat.months[0], month })),
    compareReplies: true,
    longMessages: 2,
    pair: chat.pair.map((p) => ({ ...p, emoji: { count: 3 } })),
    peakHour: { messageCount: 12 },
    nightReply: {},
    mutualNights: [[1]],
    week: {
      start: { month: 4, day: 20 },
      end: { month: 4, day: 26 },
      counts: [8, 4, 10, 33, 5, 0, 6],
      total: 66,
    },
  } as AnnualReport
  assert.deepEqual(storyPlan(data, true), [
    'cover',
    'meeting',
    'overview',
    'seasons',
    'voices',
    'replies',
    'letters',
    'media',
    'emoji',
    'rhythm',
    'hush',
    'night',
    'ticket',
    'peak',
  ])
})

it('does not repeat the selected dictionary word on the following page', () => {
  const words = ['coffee', 'tea'].map((word) => ({ word, count: 12, percentage: 50, months: [] }))
  const data = { ...chat, words, trail: { kind: 'steady' as const, term: words[1], active: 9 } }
  const pages = storyPlan(data, true)
  assert.equal(pages[pages.indexOf('words') + 1], 'wordTrail')
  assert.deepEqual(
    storyPlan(data, true, 'tea'),
    pages.filter((scene) => scene !== 'wordTrail')
  )
})

it('skips link, quote and duration stories even when evidence arrives late', () => {
  const later = startTs + 86400
  const data = {
    ...chat,
    activeDays: 12,
    words: [{ word: 'coffee', count: 12, percentage: 100, months: [] }],
    conversation: { ...chat.conversation!, startTs: later, endTs: later + 3600 },
  }
  const pages = storyPlan(
    data,
    true,
    '',
    {
      startDay: 0,
      memberIds: [1, 2],
      link: { first: 1, sent: startTs, returned: later },
      replies: {
        kind: 'batch',
        person: 0,
        edges: Array.from({ length: 5 }, (_, i) => [startTs + i, startTs + 30 + i]),
        medal: true,
      },
    },
    'peak'
  )
  assert.deepEqual(pages, ['cover', 'meeting', 'overview', 'words', 'voices', 'media', 'peak'])
})

it('keeps a sticker relay next to its peak day without moving the reader when another moment arrives late', () => {
  const data = { ...chat, activeDays: 12 }
  const moments = {
    startDay: 0,
    memberIds: [1, 2],
    stickers: { first: 0, startTs, endTs: startTs + 60, count: 23, medal: false },
    sync: { kind: 'same' as const, time: startTs - 60, count: 1 },
  }
  const normal = storyPlan(data, true, '', moments)
  assert.deepEqual(normal.slice(normal.indexOf('peak')), ['peak', 'stickers'])
  const before = storyPlan(data, true)
  const through = before.indexOf('peak') + 1
  const late = storyPlan(data, true, '', moments, 'peak')
  assert.deepEqual(late.slice(0, through), before.slice(0, through))
  assert.deepEqual(late.slice(through), ['stickers', 'sync'])
  assert.deepEqual(late.toSorted(), normal.toSorted())
})

it('keeps the group report linear with its original conversation and hour pages', () => {
  const pages = storyPlan({ ...chat, pair: [], media: undefined, showMonth: true }, false)
  assert.deepEqual(pages.slice(3), ['weekend', 'voices', 'talk', 'rhythm', 'ticket', 'peak'])
})

it('keeps the layered calendar and its featured date on a single page and respects the other history endings', () => {
  const pages = (history: Partial<NonNullable<AnnualReport['history']>>) =>
    storyPlan({ ...chat, history } as AnnualReport, true).slice(-3)
  const dates = ['2025-01-01', '2026-04-23']
  assert.deepEqual(pages({ dates }), ['peak', 'history', 'almanac'])
  assert.deepEqual(pages({ dates, terms: dates }), ['peak', 'history', 'almanac'])
  assert.deepEqual(pages({ dates: [] }), ['media', 'peak', 'history'])
})
