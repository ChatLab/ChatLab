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
import { calendar, localDay, normalizePhrase } from './achievements/model'
import { goodnight } from './achievements/regional'
import { buildExcludeKeywordsConditions } from './message-sql'

interface BrowserWordFrequencyOptions {
  jieba?: JiebaInstance
  includeMonthlyTopics?: boolean
}

export function getBrowserWordFrequency(
  db: DatabaseAdapter,
  params: WordFrequencyParams,
  { jieba, includeMonthlyTopics }: BrowserWordFrequencyOptions = {}
): WordFrequencyResult & {
  monthlyTopics?: string[][]
  report?: {
    firstId?: number
    months: { word: string; count: number; firstCount: number }[][]
    mutualNights: number[][]
    lateDays: number[][]
    nightReply?: [number, number]
    conversation?: { startTs: number; endTs: number; count: number }
    wordMonths: number[][]
    openings: Record<number, number>
    greetings: Record<number, number>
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
  let firstId: number | undefined
  const greetings: Record<number, number> = {}
  const nights = new Map<number, { sender: number; ts: number }>()
  let nightReply: [number, number] | undefined
  let exchange: { startTs: number; endTs: number; count: number; sender: number; shared: boolean } | undefined
  let conversation: { startTs: number; endTs: number; count: number } | undefined
  const mutual = new Set<number>()
  const late = new Set<number>()
  const starts = new Map<number, { ts: number; sender: number | null }>()
  const messages = db
    .prepare(
      `SELECT msg.content${includeMonthlyTopics ? ', msg.ts, msg.sender_id, msg.type' : ''}
       FROM message msg
       JOIN member m ON msg.sender_id = m.id
       WHERE ${conditions.join(' AND ')}${includeMonthlyTopics ? ' ORDER BY msg.ts, msg.id' : ''}`
    )
    .all(...queryParams) as Array<{ content: string; ts: number; sender_id: number; type: number }>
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
    let index = -1
    if (includeMonthlyTopics) {
      const { ts, sender_id: sender } = message
      firstId ??= sender
      // Use the achievement gap on the year's text and emoji stream. Exclude solo runs.
      if (!exchange || ts - exchange.endTs > 1800) {
        exchange = { startTs: ts, endTs: ts, count: 1, sender, shared: false }
      } else {
        exchange.endTs = ts
        exchange.count++
        exchange.shared ||= exchange.sender !== sender
        if (
          exchange.shared &&
          (!conversation ||
            ts - exchange.startTs > conversation.endTs - conversation.startTs ||
            exchange.startTs === conversation.startTs)
        )
          conversation = { startTs: exchange.startTs, endTs: ts, count: exchange.count }
      }
      const date = new Date(ts * 1000)
      index = date.getMonth()
      const day = localDay(ts)
      const hour = date.getHours()
      const lateHour = hour >= 22 || hour < 5
      if (lateHour) late.add(day)
      if (message.type === MessageType.TEXT) {
        const prev = starts.get(day)
        if (!prev || ts < prev.ts) starts.set(day, { ts, sender })
        else if (ts === prev.ts && sender !== prev.sender) prev.sender = null
        if (goodnight.has(normalizePhrase(message.content))) {
          greetings[sender] = (greetings[sender] ?? 0) + 1
          // As in the achievement rules, greetings across midnight share a night.
          const evening = day - Number(hour < 12)
          if (timeFilter?.startTs === undefined || evening >= localDay(timeFilter.startTs)) {
            const last = nights.get(evening)
            if (last && last.sender !== sender) {
              mutual.add(evening)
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
      if (month) month.set(word, (month.get(word) ?? 0) + 1)
      if (speaker) speaker.set(word, (speaker.get(word) ?? 0) + 1)
    }
  }

  const tieLocale = chinese ? undefined : locale
  const { words, totalWords, uniqueWords } = rankWordCounts(frequencies, minCount, topN, tieLocale)
  function groupDates(dates: Set<number>) {
    const result = Array.from({ length: 12 }, () => [] as number[])
    for (const day of [...dates].sort((a, b) => a - b)) {
      const d = calendar(day)
      result[d.getUTCMonth()].push(d.getUTCDate())
    }
    return result
  }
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
        mutualNights: groupDates(mutual),
        nightReply,
        conversation,
        wordMonths: [...words.keys()].map((word) => months?.map((month) => month.get(word) ?? 0) ?? []),
        lateDays: groupDates(late),
        greetings,
        openings,
      },
    }),
  }
}
