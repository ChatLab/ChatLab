import type { BatchSegmentResult, SegmentOptions, SupportedLocale } from './types'
import { MEANINGFUL_POS_TAGS } from './pos-tags'
import { isStopword } from './stopwords'
import { cleanText, isValidWord } from './text-utils'

export interface JiebaInstance {
  cut(text: string, hmm?: boolean): string[]
  tag(text: string): Array<{ tag: string; word: string }>
}

/** Both native and WASM bindings expose the same synchronous Jieba API. */
export function createChineseSegmenter(
  jieba: JiebaInstance,
  locale: SupportedLocale,
  { minLength = 2, posFilterMode = 'meaningful', customPosTags, enableStopwords = true }: SegmentOptions
) {
  const allowedTags = posFilterMode === 'custom' && customPosTags ? new Set(customPosTags) : MEANINGFUL_POS_TAGS
  const posTagStats = new Map<string, number>()
  const valid = (word: string) => isValidWord(word, locale, minLength, enableStopwords, isStopword)

  function segment(text: string): string[] {
    const cleaned = cleanText(text)
    if (!cleaned) return []
    const words: string[] = []
    for (const { tag, word } of jieba.tag(cleaned)) {
      if (!valid(word)) continue
      // POS distribution includes valid words even when excluded from the cloud.
      posTagStats.set(tag, (posTagStats.get(tag) ?? 0) + 1)
      if (allowedTags.has(tag)) words.push(word)
    }
    return posFilterMode === 'all' ? jieba.cut(cleaned, false).filter(valid) : words
  }

  return { segment, posTagStats }
}

export function rankWordCounts(
  counts: Map<string, number>,
  minCount: number,
  topN: number,
  tieLocale?: string
): BatchSegmentResult {
  const filtered = [...counts].filter(([, count]) => count >= minCount)
  const totalWords = filtered.reduce((sum, [, count]) => sum + count, 0)
  const sorted = filtered
    .sort((a, b) => b[1] - a[1] || (tieLocale ? a[0].localeCompare(b[0], tieLocale) : 0))
    .slice(0, Math.max(0, topN))
  return { words: new Map(sorted), uniqueWords: filtered.length, totalWords }
}
