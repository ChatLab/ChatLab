import { isStopword, isSystemMessageContent, rankWordCounts, stripVoiceTranscriptionPrefix } from '../nlp'
import { isSystemPlaceholderContent } from './advanced/text-filters'
import { Counts, hello, normalizePhrase, simple, units } from './achievements/model'
import { language } from './achievements/regional'
import { replyAwards } from './achievements/statistics'

const trailingPunctuation = /[\s\p{P}~～]+$/u

// Keep the annual word and phrase counts in the same pass, in the report's speaker order.
export class SpeakerVocabulary {
  words = new Counts()
  endings = new Counts()
  phrases = new Map<string, { count: number; id: number }>()
  repeated = new Set<string>()

  read(id: number, content: string, locale: string) {
    const text = stripVoiceTranscriptionPrefix(content)
    if (text.length < 2 || isSystemPlaceholderContent(text) || isSystemMessageContent(text)) return
    const bare = text.replace(trailingPunctuation, '')
    if (bare.length < 2 || !/\p{L}/u.test(bare) || /https?:\/\/|[\n@【】[\]]/i.test(text)) return
    const last = bare.at(-1)!
    if ('啦呀嘛啊吧呢哦噢哇哟喲唄呗喽囉咯哒耶嘞よね'.includes(last)) this.endings.add(last)

    // Preserve exact spelling and punctuation for whole-message counts. Only use
    // normalization to reject lookalikes shared by both people.
    if (text.length > 18 || !/^[\p{L}\p{M}\p{P} ~～]+$/u.test(text)) return
    const key = normalizePhrase(bare)
    if (simple(key) || hello(key) || language(key) || isStopword(key, locale)) return
    const entry = this.phrases.get(text) ?? { count: 0, id }
    entry.count++
    this.phrases.set(text, entry)
    if (entry.count === 2) this.repeated.add(key)
  }
}

export function sharedDictionary(
  speakers: SpeakerVocabulary[],
  months: Map<string, number>[] | undefined,
  minCount: number,
  tieLocale?: string
) {
  const [a, b] = speakers.map((s) => rankWordCounts(s.words, minCount, 100, tieLocale).words)
  let overlap = 0
  let word = '',
    count = 0
  for (const [term, left] of a) {
    const right = b.get(term)
    if (!right) continue
    overlap++
    if (left + right > count) {
      word = term
      count = left + right
    }
  }
  if (!overlap) return
  return {
    word,
    count,
    counts: [a.get(word)!, b.get(word)!],
    sizes: [a.size, b.size],
    overlap,
    months: months?.map((m) => m.get(word) ?? 0) ?? [],
  }
}

export function speakingHabit(speakers: SpeakerVocabulary[]) {
  const phrases = speakers.flatMap((speaker, i) => {
    let phrase = '',
      count = 1,
      id = 0
    const other = speakers[1 - i]
    for (const [text, item] of speaker.phrases) {
      if (
        item.count <= count ||
        other.phrases.has(text) ||
        other.repeated.has(normalizePhrase(text.replace(trailingPunctuation, '')))
      )
        continue
      phrase = text
      count = item.count
      id = item.id
    }
    if (!phrase) return []
    const key = normalizePhrase(phrase)
    const award = replyAwards.find(([, , pattern]) => pattern.test(key))
    return [{ id, count, length: units(phrase).length, award: award?.[0] }]
  })
  // Only send message IDs to the page. Text is fetched on explicit request.
  if (phrases.length === 2) return { kind: 'phrases' as const, items: phrases }

  const endings = speakers.flatMap((s, i) => {
    const ending = s.endings.winner()
    const count = s.endings.n(ending)
    return count >= 3 && count >= 2 * speakers[1 - i].endings.n(ending) ? [{ ending, count }] : []
  })
  return endings.length === 2 ? { kind: 'endings' as const, items: endings } : undefined
}
