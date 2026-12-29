import { ref, shallowRef, watch, type Ref } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import { TOPIC_POS_TAGS } from '@openchatlab/core'
import type { RpcRequestOptions } from '@openchatlab/web-runtime'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { reportError } from '@/services/log-report'
import { useWordFilterStore } from '@/stores/wordFilter'
import type { LocaleType } from '@/i18n'
import { useDataService } from '@/services'
import { MessageType, type AnalysisSession } from '@/types/base'
import { busiestWeek, calendarHighlight, compareHours } from './annual/calendar'
import { wordStory } from './annual/wordStory'

async function readYear(
  session: AnalysisSession,
  year: number,
  hasEarlier: boolean,
  language: LocaleType,
  excludeWords: string[],
  options: RpcRequestOptions
) {
  const sessionId = session.id
  const isPrivate = session.type === 'private'
  const start = dayjs(new Date(year, 0, 1))
  const timeFilter = { startTs: start.unix(), endTs: start.endOf('year').unix() }
  const data = useDataService()
  const [days, distribution, members] = await Promise.all([
    data.getDailyActivity(sessionId, timeFilter),
    data.getTimeDistribution(sessionId, timeFilter),
    data.getMemberActivity(sessionId, timeFilter),
  ])
  const { hourly: hours, weekday, heatmap } = distribution
  if (!days.length || !hours.length) return null
  options.signal?.throwIfAborted()
  const total = days.reduce((sum, day) => sum + day.messageCount, 0)
  const images = days.reduce((sum, day) => sum + day.imageCount, 0)
  const characters = days.reduce((sum, day) => sum + day.characterCount, 0)
  const texts = days.reduce((sum, day) => sum + day.textCount, 0)
  const pair = isPrivate && members.length === 2 ? [...members] : []
  // Keep the same left and right speakers as the opening and the previous chapter.
  if (pair.length && (!session.ownerId || pair[0].platformId === session.ownerId)) pair.reverse()

  const compareMedia = pair.length === 2 && texts >= 3 && characters > 0 && images >= 3
  const leftDays =
    compareMedia || (pair.length === 2 && days.length >= 14)
      ? data.getDailyActivity(sessionId, { ...timeFilter, memberId: pair[0].memberId })
      : []
  async function readMedia() {
    if (!isPrivate || total - texts < 3) return
    if (compareMedia) {
      const left = await leftDays
      const written = left.reduce((sum, day) => sum + day.characterCount, 0)
      const pictures = left.reduce((sum, day) => sum + day.imageCount, 0)
      // Compare only clear, opposing majorities. Each row has its own unit and denominator.
      if (
        (written * 3 >= characters * 2 && pictures * 3 <= images) ||
        (written * 3 <= characters && pictures * 3 >= images * 2)
      ) {
        return { kind: 'split' as const, written, pictures }
      }
    }
    options.signal?.throwIfAborted()
    const types = await data.getMessageTypeDistribution(sessionId, timeFilter)
    const shares = types.filter(({ type }) => [MessageType.LINK, MessageType.VIDEO, MessageType.SHARE].includes(type))
    const count = shares.reduce((sum, item) => sum + item.count, 0)
    if (count >= 3 && count * 2 >= total - texts) return { kind: 'shares' as const, items: shares, count }
    if (types.length > 1) return { kind: 'mix' as const, items: types, count: total }
    return undefined
  }

  const peakDay = days.reduce((max, day) => (day.messageCount > max.messageCount ? day : max))
  const peakHour = hours.reduce((max, hour) => (hour.messageCount > max.messageCount ? hour : max))
  const comparedHours = isPrivate ? compareHours(days, heatmap) : undefined
  const maxDayCount = Math.max(...weekday.map((w) => w.messageCount))
  const busiest = weekday.filter((d) => d.messageCount === maxDayCount)
  const peakWeekday = isPrivate && !comparedHours && days.length > 1 && busiest.length === 1 ? busiest[0] : undefined
  const date = dayjs(peakDay.date)
  async function readRelationship() {
    if (!pair.length) return
    try {
      return await useBrowserRuntimeRpc().request(
        'analysis.relationship',
        {
          sessionId,
          filter: timeFilter,
          options: { annualReport: true },
        },
        options
      )
    } catch (error) {
      if (!options.signal?.aborted)
        reportError('Failed to read annual conversation statistics', error instanceof Error ? error.stack : undefined)
      return undefined
    }
  }
  async function readHistory() {
    if (!isPrivate || !hasEarlier) return
    try {
      const { history, range, years } = await useBrowserRuntimeRpc().request(
        'analysis.journey',
        { sessionId, filter: { endTs: timeFilter.endTs }, annualReport: true },
        options
      )
      const recorded = years.filter((item) => item.activeDays)
      if (!history || !range || recorded.length < 2) return
      const past = years.slice(-6, -1).reduce((sum, y) => sum + y.messageCount, 0)
      return {
        ...history,
        years,
        recorded: recorded.length,
        activeDays: range.activeDays,
        previous: history.covered && total > past ? past : undefined,
      }
    } catch (error) {
      if (!options.signal?.aborted)
        reportError('Failed to read annual chat history', error instanceof Error ? error.stack : undefined)
      return undefined
    }
  }
  const [participants, longMessages, media, left, relationship, history] = await Promise.all([
    data.getMemberActivity(sessionId, { startTs: date.unix(), endTs: date.endOf('day').unix() }),
    isPrivate && characters > 500 ? data.getLongMessageCount(sessionId, timeFilter, 501) : 0,
    readMedia(),
    leftDays,
    readRelationship(),
    readHistory(),
  ])
  options.signal?.throwIfAborted()
  const {
    words,
    monthlyTopics,
    report: facts,
  } = await useBrowserRuntimeRpc().request(
    'analysis.wordFrequency',
    {
      sessionId,
      params: {
        locale: language,
        timeFilter,
        topN: 36,
        posFilterMode: 'custom',
        customPosTags: [...TOPIC_POS_TAGS],
        excludeWords,
      },
      includeMonthlyTopics: true,
      includeEmoji: pair.length === 2,
      reportPair: pair.map((person) => person.memberId),
      peakDate: isPrivate && days.length > 1 ? peakDay.date : undefined,
    },
    options
  )
  const appearances = new Map<string, number>()
  for (const list of facts?.months ?? [])
    for (const item of list) appearances.set(item.word, (appearances.get(item.word) ?? 0) + 1)
  // Prefer a word specific to this month. A recurring greeting should not occupy every month.
  function representative(month: number) {
    const items = facts?.months[month] ?? []
    const shared = members.length === 2 ? items.filter((x) => x.firstCount > 0 && x.count > x.firstCount) : []
    const score = (x: (typeof items)[number]) => x.count / appearances.get(x.word)!
    return (shared.length ? shared : [...items]).sort((a, b) => score(b) - score(a))[0]
  }
  const months = Array.from({ length: 12 }, (_, month) => ({
    month,
    count: 0,
    texts: 0,
    characters: 0,
    images: 0,
    representative: representative(month),
    ranked: facts?.months[month] ?? [],
    topics: monthlyTopics?.[month] ?? [],
    daily: Array<number>(start.month(month).daysInMonth()).fill(0),
  }))
  for (const day of days) {
    const date = dayjs(day.date)
    const month = months[date.month()]
    month.count += day.messageCount
    month.texts += day.textCount
    month.characters += day.characterCount
    month.images += day.imageCount
    month.daily[date.date() - 1] = day.messageCount
  }
  const { longest, highlight, tenThousand } = calendarHighlight(days, left)
  const peakMonth = months.reduce((best, m) => (m.count > best.count ? m : best))
  const week = isPrivate ? busiestWeek(months.map((m) => m.daily)) : undefined
  const showMonth = !isPrivate || Math.max(...peakMonth.daily) * 2 <= peakMonth.count
  const talk = facts?.conversation
  const mergeTalk = !!talk && talk.endTs - talk.startTs >= 60 && (facts?.peakOverlap ?? 0) * 2 > peakDay.messageCount
  const voices = members.map(({ memberId, platformId, name, messageCount }) => ({
    memberId,
    platformId,
    name,
    messageCount,
    openings: facts?.openings[memberId] ?? 0,
    greetings: facts?.greetings[memberId] ?? 0,
  }))
  const people = pair.map(({ memberId, name }) => {
    const turns = relationship?.members.find((m) => m.memberId === memberId)
    const interval = relationship?.responseLatency.find((m) => m.memberId === memberId)
    const samples =
      relationship?.monthlyResponseLatency.reduce(
        (n, month) => n + (month.members.find((m) => m.memberId === memberId)?.responseCount ?? 0),
        0
      ) ?? 0
    return {
      memberId,
      name,
      emoji: facts?.emoji?.favorites[memberId],
      starts: turns?.totalInitiateCount ?? 0,
      ends: turns?.totalCloseCount ?? 0,
      average: interval?.avgResponseTime ?? 0,
      samples,
      morningFirst: facts?.morningFirst[memberId] ?? 0,
      nightFirst: facts?.nightFirst[memberId] ?? 0,
    }
  })
  const segments =
    relationship && relationship.totalSessions >= 2 && people.some((p) => p.starts) && people.some((p) => p.ends)
      ? relationship.totalSessions
      : 0
  const [low, high] = people.map((p) => p.average).sort((a, b) => a - b)
  const compareReplies =
    people.length === 2 && people.every((p) => p.samples >= 3) && low > 0 && high - low >= 10 && high >= low * 1.5
  const terms = words.map((w, i) => ({ ...w, months: facts?.wordMonths[i] ?? [] }))
  const weekend = days.reduce((sum, day) => sum + ([0, 6].includes(dayjs(day.date).day()) ? day.messageCount : 0), 0)
  return {
    year,
    history,
    language,
    topicsReady: !!monthlyTopics,
    words: terms,
    dictionary: facts?.dictionary,
    habit: facts?.habit,
    trail: isPrivate
      ? wordStory(
          terms,
          months.map((m) => m.texts)
        )
      : undefined,
    timeFilter,
    hours,
    comparedHours,
    peakWeekday,
    peakDay,
    peakHour,
    total,
    images,
    characters,
    longMessages,
    media,
    pair: people,
    segments,
    compareReplies,
    distinctEmoji: facts?.emoji?.distinct ?? 0,
    months,
    weekend,
    longest,
    highlight: isPrivate ? highlight : undefined,
    tenThousand: isPrivate ? tenThousand : undefined,
    voices,
    firstId: facts?.firstId,
    mutualNights: facts?.mutualNights ?? [],
    mutualMornings: facts?.mutualMornings ?? [],
    bothGreetings: facts?.bothGreetings,
    nightReply: facts?.nightReply,
    conversation: talk,
    mergeTalk,
    peakTopics: facts?.peakTopics ?? [],
    firstDayCount: days[0].messageCount,
    lateDays: facts?.lateDays ?? [],
    peakMonth,
    showMonth,
    week,
    peakDays: days.filter((d) => d.messageCount === peakDay.messageCount).map((d) => d.date),
    activeDays: days.length,
    first: days[0].date,
    last: days[days.length - 1].date,
    memberCount: members.length,
    mostActiveMemberId: members[0]?.platformId,
    participantCount: participants.length,
    speakers: participants
      .slice(0, 8)
      .map(({ platformId, name, messageCount }) => ({ platformId, name, messageCount })),
  }
}

export type AnnualReport = NonNullable<Awaited<ReturnType<typeof readYear>>>

export function useAnnualReport(session: AnalysisSession, year: Ref<number | undefined>, visible: Ref<boolean>) {
  const sessionId = session.id
  const { locale } = useI18n()
  const wordFilters = useWordFilterStore()
  const years = ref<number[]>([])
  const report = shallowRef<Awaited<ReturnType<typeof readYear>>>(null)
  const failed = ref(false)
  const loading = ref(true)
  const retry = ref(0)
  const stage = ref<'messages' | 'jieba' | 'topics'>('messages')

  // An analysis filter change can invalidate an in-flight Worker request. Resume unfinished reads on return.
  watch(
    [visible, year, locale, retry],
    async ([show, selected, language], _, onCleanup) => {
      const cached = report.value
      if (!show || (cached?.topicsReady && cached.year === selected && cached.language === language)) return
      const controller = new AbortController()
      const { signal } = controller
      onCleanup(() => controller.abort())
      failed.value = false
      loading.value = true
      report.value = null
      stage.value = 'messages'
      try {
        if (!years.value.length) {
          const activity = await useDataService().getYearlyActivity(sessionId)
          if (signal.aborted) return
          years.value = activity.map((item) => item.year).sort((a, b) => b - a)
        }
        if (!years.value.length) return
        if (!selected || !years.value.includes(selected)) {
          year.value = years.value[0]
          return
        }
        const data = await readYear(
          session,
          selected,
          years.value.some((y) => y < selected),
          language as LocaleType,
          [...wordFilters.getExcludeWords(sessionId)],
          {
            signal,
            onProgress: ({ stage: current }) => {
              if (current === 'preparing-jieba') stage.value = 'jieba'
              if (current === 'counting-words') stage.value = 'topics'
            },
          }
        )
        if (!signal.aborted) report.value = data
      } catch (error) {
        if (!signal.aborted) {
          failed.value = true
          console.error('Failed to load annual report', error)
        }
      } finally {
        if (!signal.aborted) loading.value = false
      }
    },
    { immediate: true }
  )

  return { years, report, loading, failed, stage, retry }
}
