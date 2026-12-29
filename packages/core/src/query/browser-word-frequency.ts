import type { DatabaseAdapter } from '../interfaces'
import { MessageType } from '@openchatlab/shared-types'
import {
  cleanText,
  createChineseSegmenter,
  rankWordCounts,
  type JiebaInstance,
  isStopword,
  isSystemMessageContent,
  isValidWord,
  type WordFrequencyParams,
  type WordFrequencyResult,
} from '../nlp'
import {
  calendar,
  Counts,
  emojiPattern,
  localDay,
  morning,
  night,
  normalizePhrase,
  units,
  withoutLinks,
} from './achievements/model'
import { goodnight } from './achievements/regional'
import { sharedDictionary, SpeakerVocabulary, speakingHabit } from './annual-vocabulary'
import { buildExcludeKeywordsConditions } from './message-sql'

interface BrowserWordFrequencyOptions {
  jieba?: JiebaInstance
  includeMonthlyTopics?: boolean
  includeEmoji?: boolean
  reportPair?: number[]
  peakDate?: string
}

function summarizeEmoji(senders: Map<number, Counts>) {
  const distinct = new Set<string>()
  const favorites: Record<number, { symbol: string; count: number; tied: boolean }> = {}
  for (const [sender, counts] of senders) {
    for (const symbol of counts.keys()) distinct.add(symbol)
    const [first, second] = [...counts].sort((a, b) => b[1] - a[1])
    if (first) favorites[sender] = { symbol: first[0], count: first[1], tied: first[1] === second?.[1] }
  }
  return { distinct: distinct.size, favorites }
}

type Greeting = { ts: number; sender: number; mutual: boolean; tied: boolean }

// Messages arrive in timestamp order. A repeated greeting never replaces the first one.
function greet(entries: Map<number, Greeting>, day: number, ts: number, sender: number) {
  const first = entries.get(day)
  if (!first) entries.set(day, { ts, sender, mutual: false, tied: false })
  else if (first.sender !== sender) {
    first.mutual = true
    if (ts === first.ts) first.tied = true
  }
}

export function getBrowserWordFrequency(
  db: DatabaseAdapter,
  params: WordFrequencyParams,
  { jieba, includeMonthlyTopics, includeEmoji, reportPair, peakDate }: BrowserWordFrequencyOptions = {}
): WordFrequencyResult & {
  monthlyTopics?: string[][]
  report?: {
    firstId?: number
    months: { word: string; count: number; firstCount: number }[][]
    mutualNights: number[][]
    mutualMornings: number[][]
    morningFirst: Record<number, number>
    nightFirst: Record<number, number>
    bothGreetings?: string
    lateDays: number[][]
    nightReply?: [number, number]
    conversation?: { startTs: number; endTs: number; count: number }
    wordMonths: number[][]
    openings: Record<number, number>
    greetings: Record<number, number>
    emoji?: ReturnType<typeof summarizeEmoji>
    dictionary?: ReturnType<typeof sharedDictionary>
    habit?: ReturnType<typeof speakingHabit>
    peakTopics: { word: string; ts: number; count: number }[]
    peakOverlap: number
  }
} {
  const {
    locale,
    timeFilter,
    memberId,
    topN = 100,
    minWordLength = locale.startsWith('zh') || locale.startsWith('ja') ? 2 : 3,
    minCount = 2,
    enableStopwords = true,
    excludeWords = [],
    excludeKeywords,
  } = params
  const conditions = [
    "COALESCE(m.account_name, '') != '系统消息'",
    `msg.type IN (${MessageType.TEXT}, ${MessageType.EMOJI})`,
    'msg.content IS NOT NULL',
    "TRIM(msg.content) != ''",
  ]
  const queryParams: unknown[] = []

  if (timeFilter?.startTs !== undefined) {
    conditions.push('msg.ts >= ?')
    queryParams.push(timeFilter.startTs)
  }
  if (timeFilter?.endTs !== undefined) {
    conditions.push('msg.ts <= ?')
    queryParams.push(timeFilter.endTs)
  }
  if (memberId !== undefined && memberId !== null) {
    conditions.push('msg.sender_id = ?')
    queryParams.push(memberId)
  }
  if (excludeKeywords?.length) {
    const excluded = buildExcludeKeywordsConditions(excludeKeywords)
    conditions.push(...excluded.conditions)
    queryParams.push(...excluded.params)
  }

  // Without Chinese POS tags, frequent replies can crowd out the actual topics.
  const months =
    includeMonthlyTopics && (!locale.startsWith('zh') || jieba)
      ? Array.from({ length: 12 }, () => new Map<string, number>())
      : undefined
  // Collect just the report aggregates during the existing tokenization pass.
  const firstCounts = months?.map(() => new Map<string, number>())
  const peak = peakDate ? localDay(new Date(peakDate + 'T00:00:00').getTime() / 1000) : undefined
  const periods =
    peak !== undefined && months
      ? Array.from({ length: 3 }, () => ({
          counts: new Map<string, number>(),
          first: new Map<string, number>(),
        }))
      : []
  let overlap = 0,
    peakOverlap = 0
  let firstId: number | undefined
  const greetings: Record<number, number> = {}
  const emoji = includeEmoji ? new Map<number, Counts>() : undefined
  const speakers =
    includeMonthlyTopics && reportPair?.length === 2 ? reportPair.map(() => new SpeakerVocabulary()) : undefined
  const nights = new Map<number, { sender: number; ts: number }>()
  let nightReply: [number, number] | undefined
  let exchange: { startTs: number; endTs: number; count: number; sender: number; shared: boolean } | undefined
  let conversation: { startTs: number; endTs: number; count: number } | undefined
  const mornings = new Map<number, Greeting>()
  const evenings = new Map<number, Greeting>()
  const calendarNights = new Map<number, Greeting>()
  const late = new Set<number>()
  const starts = new Map<number, { ts: number; sender: number | null }>()
  const messages = db
    .prepare(
      `SELECT msg.content${includeMonthlyTopics ? ', msg.id, msg.ts, msg.sender_id, msg.type' : ''}
       FROM message msg
       JOIN member m ON msg.sender_id = m.id
       WHERE ${conditions.join(' AND ')}${includeMonthlyTopics ? ' ORDER BY msg.ts, msg.id' : ''}`
    )
    .all(...queryParams) as Array<{ content: string; id: number; ts: number; sender_id: number; type: number }>
  const chinese = jieba && createChineseSegmenter(jieba, locale, { ...params, minLength: minWordLength })
  const segmenter =
    !chinese && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(locale, { granularity: 'word' }) : null
  const excludedWords = new Set(excludeWords.map((word) => word.trim().toLocaleLowerCase(locale)).filter(Boolean))
  const frequencies = new Map<string, number>()
  let totalMessages = 0

  function tokenize(text: string) {
    if (chinese) return chinese.segment(text)
    const cleaned = cleanText(text)
    const words = segmenter
      ? [...segmenter.segment(cleaned)].filter((item) => item.isWordLike).map((item) => item.segment)
      : (cleaned.match(/[\p{Letter}\p{Number}]+/gu) ?? [])
    return words
      .map((word) => word.toLocaleLowerCase(locale))
      .filter((word) => isValidWord(word, locale, minWordLength, enableStopwords, isStopword))
  }

  for (const message of messages) {
    if (isSystemMessageContent(message.content)) continue
    totalMessages++
    const vocabulary = reportPair && speakers?.[reportPair.indexOf(message.sender_id)]
    let index = -1
    let period: (typeof periods)[number] | undefined
    if (includeMonthlyTopics) {
      const { ts, sender_id: sender } = message
      const day = localDay(ts)
      firstId ??= sender
      // Use the achievement gap on the year's text and emoji stream. Exclude solo runs.
      if (!exchange || ts - exchange.endTs > 1800) {
        overlap = Number(day === peak)
        exchange = { startTs: ts, endTs: ts, count: 1, sender, shared: false }
      } else {
        if (day === peak) overlap++
        exchange.endTs = ts
        exchange.count++
        exchange.shared ||= exchange.sender !== sender
        if (
          exchange.shared &&
          (!conversation ||
            ts - exchange.startTs > conversation.endTs - conversation.startTs ||
            exchange.startTs === conversation.startTs)
        ) {
          conversation = { startTs: exchange.startTs, endTs: ts, count: exchange.count }
          peakOverlap = overlap
        }
      }
      const date = new Date(ts * 1000)
      index = date.getMonth()
      const hour = date.getHours()
      const lateHour = hour >= 22 || hour < 5
      if (lateHour) late.add(day)
      if (message.type === MessageType.TEXT) {
        vocabulary?.read(message.id, message.content, locale)
        if (day === peak) period = periods[hour < 12 ? 0 : hour < 18 ? 1 : 2]
        if (emoji && emojiPattern.test(message.content)) {
          const counts = emoji.get(sender) ?? new Counts()
          for (const symbol of units(withoutLinks(message.content))) {
            if (emojiPattern.test(symbol)) counts.add(symbol)
          }
          emoji.set(sender, counts)
        }
        const prev = starts.get(day)
        if (!prev || ts < prev.ts) starts.set(day, { ts, sender })
        else if (ts === prev.ts && sender !== prev.sender) prev.sender = null
        const phrase = normalizePhrase(message.content)
        if (morning(phrase)) greet(mornings, day, ts, sender)
        if (goodnight.has(phrase)) {
          // M022 uses a narrower vocabulary and a calendar day, independent of the noon boundary.
          if (night(phrase)) greet(calendarNights, day, ts, sender)
          greetings[sender] = (greetings[sender] ?? 0) + 1
          // As in the achievement rules, greetings across midnight share a night.
          const evening = day - Number(hour < 12)
          if (timeFilter?.startTs === undefined || evening >= localDay(timeFilter.startTs)) {
            greet(evenings, evening, ts, sender)
            const last = nights.get(evening)
            if (last && last.sender !== sender && last.ts < ts) {
              // The scene shows actual clock times, so choose an exchange inside the late-hour window.
              const lastHour = new Date(last.ts * 1000).getHours()
              if (
                lateHour &&
                (lastHour >= 22 || lastHour < 5) &&
                (!nightReply || ts - last.ts < nightReply[1] - nightReply[0])
              )
                nightReply = [last.ts, ts]
            }
            nights.set(evening, { sender, ts })
          }
        }
      }
    }
    const month = months?.[index]
    const speaker = message.sender_id === firstId ? firstCounts?.[index] : undefined
    for (const word of tokenize(message.content)) {
      if (excludedWords.size && excludedWords.has(word.toLocaleLowerCase(locale))) continue
      frequencies.set(word, (frequencies.get(word) ?? 0) + 1)
      vocabulary?.words.add(word)
      if (month) month.set(word, (month.get(word) ?? 0) + 1)
      if (speaker) speaker.set(word, (speaker.get(word) ?? 0) + 1)
      if (period) {
        period.counts.set(word, (period.counts.get(word) ?? 0) + 1)
        if (!period.first.has(word)) period.first.set(word, message.ts)
      }
    }
  }

  const tieLocale = chinese ? undefined : locale
  const peakTopics: { word: string; ts: number; count: number }[] = []
  for (const period of periods) {
    for (const previous of peakTopics) period.counts.delete(previous.word)
    const [top] = rankWordCounts(period.counts, minCount, 1, tieLocale).words
    if (top) peakTopics.push({ word: top[0], count: top[1], ts: period.first.get(top[0])! })
  }
  const { words, totalWords, uniqueWords } = rankWordCounts(frequencies, minCount, topN, tieLocale)
  function groupDates(dates: Set<number>) {
    const result = Array.from({ length: 12 }, () => [] as number[])
    for (const day of [...dates].sort((a, b) => a - b)) {
      const d = calendar(day)
      result[d.getUTCMonth()].push(d.getUTCDate())
    }
    return result
  }
  function summarizeGreetings(entries: Map<number, Greeting>) {
    const dates = new Set<number>()
    const first: Record<number, number> = {}
    for (const [day, greeting] of entries) {
      if (!greeting.mutual) continue
      dates.add(day)
      if (!greeting.tied) first[greeting.sender] = (first[greeting.sender] ?? 0) + 1
    }
    return { dates: groupDates(dates), first }
  }
  const am = summarizeGreetings(mornings)
  const pm = summarizeGreetings(evenings)
  const both = [...mornings.keys()].find((day) => mornings.get(day)!.mutual && calendarNights.get(day)?.mutual)
  const openings: Record<number, number> = {}
  for (const { sender } of starts.values()) if (sender !== null) openings[sender] = (openings[sender] ?? 0) + 1
  const rankedMonths = months?.map((counts, index) =>
    [...rankWordCounts(counts, minCount, 12, tieLocale).words].map(([word, count]) => ({
      word,
      count,
      firstCount: firstCounts![index].get(word) ?? 0,
    }))
  )
  const rankedTotal = [...words.values()].reduce((sum, count) => sum + count, 0)
  return {
    words: [...words].map(([word, count]) => ({
      word,
      count,
      percentage: rankedTotal > 0 ? Math.round((count / rankedTotal) * 10_000) / 100 : 0,
    })),
    totalWords,
    totalMessages,
    uniqueWords,
    ...(chinese && { posTagStats: [...chinese.posTagStats].map(([tag, count]) => ({ tag, count })) }),
    ...(rankedMonths && { monthlyTopics: rankedMonths.map((items) => items.slice(0, 3).map((item) => item.word)) }),
    ...(includeMonthlyTopics && {
      report: {
        firstId,
        months: rankedMonths ?? [],
        mutualNights: pm.dates,
        mutualMornings: am.dates,
        morningFirst: am.first,
        nightFirst: pm.first,
        bothGreetings: both === undefined ? undefined : calendar(both).toISOString().slice(0, 10),
        nightReply,
        conversation,
        peakTopics,
        peakOverlap,
        wordMonths: [...words.keys()].map((word) => months?.map((month) => month.get(word) ?? 0) ?? []),
        lateDays: groupDates(late),
        greetings,
        openings,
        ...(emoji && { emoji: summarizeEmoji(emoji) }),
        ...(speakers && {
          dictionary: sharedDictionary(speakers, months, minCount, tieLocale),
          habit: speakingHabit(speakers),
        }),
      },
    }),
  }
}
