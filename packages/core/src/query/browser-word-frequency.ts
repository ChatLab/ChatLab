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
import { buildExcludeKeywordsConditions } from './message-sql'

interface BrowserWordFrequencyOptions {
  jieba?: JiebaInstance
  includeMonthlyTopics?: boolean
}

export function getBrowserWordFrequency(
  db: DatabaseAdapter,
  params: WordFrequencyParams,
  { jieba, includeMonthlyTopics }: BrowserWordFrequencyOptions = {}
): WordFrequencyResult & { monthlyTopics?: string[][] } {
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
  const messages = db
    .prepare(
      `SELECT msg.content${months ? ', msg.ts' : ''}
       FROM message msg
       JOIN member m ON msg.sender_id = m.id
       WHERE ${conditions.join(' AND ')}`
    )
    .all(...queryParams) as Array<{ content: string; ts: number }>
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
    const month = months?.[new Date(message.ts * 1000).getMonth()]
    for (const word of tokenize(message.content)) {
      if (excludedWords.size && excludedWords.has(word.toLocaleLowerCase(locale))) continue
      frequencies.set(word, (frequencies.get(word) ?? 0) + 1)
      if (month) month.set(word, (month.get(word) ?? 0) + 1)
    }
  }

  const tieLocale = chinese ? undefined : locale
  const { words, totalWords, uniqueWords } = rankWordCounts(frequencies, minCount, topN, tieLocale)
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
    ...(months && {
      monthlyTopics: months.map((counts) => [...rankWordCounts(counts, minCount, 3, tieLocale).words.keys()]),
    }),
  }
}
