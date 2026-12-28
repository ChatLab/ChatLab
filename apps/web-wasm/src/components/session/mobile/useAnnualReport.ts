import { ref, shallowRef, watch, type Ref } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import { TOPIC_POS_TAGS } from '@openchatlab/core'
import type { RpcRequestOptions } from '@openchatlab/web-runtime'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { useWordFilterStore } from '@/stores/wordFilter'
import type { LocaleType } from '@/i18n'
import { useDataService } from '@/services'

async function readYear(
  sessionId: string,
  year: number,
  language: LocaleType,
  excludeWords: string[],
  options: RpcRequestOptions
) {
  const start = dayjs(new Date(year, 0, 1))
  const timeFilter = { startTs: start.unix(), endTs: start.endOf('year').unix() }
  const data = useDataService()
  const [days, hours, members] = await Promise.all([
    data.getDailyActivity(sessionId, timeFilter),
    data.getHourlyActivity(sessionId, timeFilter),
    data.getMemberActivity(sessionId, timeFilter),
  ])
  if (!days.length || !hours.length) return null
  const peakDay = days.reduce((max, day) => (day.messageCount > max.messageCount ? day : max))
  const peakHour = hours.reduce((max, hour) => (hour.messageCount > max.messageCount ? hour : max))
  const date = dayjs(peakDay.date)
  const participants = await data.getMemberActivity(sessionId, {
    startTs: date.unix(),
    endTs: date.endOf('day').unix(),
  })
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
    },
    options
  )
  const total = days.reduce((sum, day) => sum + day.messageCount, 0)
  const images = days.reduce((sum, day) => sum + day.imageCount, 0)
  const characters = days.reduce((sum, day) => sum + day.characterCount, 0)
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
    month.characters += day.characterCount
    month.images += day.imageCount
    month.daily[date.date() - 1] = day.messageCount
  }
  let streak = 0,
    longest = 0,
    previous = ''
  for (const day of days) {
    streak = previous === dayjs(day.date).subtract(1, 'day').format('YYYY-MM-DD') ? streak + 1 : 1
    longest = Math.max(longest, streak)
    previous = day.date
  }
  const voices = members.map(({ memberId, platformId, name, messageCount }) => ({
    memberId,
    platformId,
    name,
    messageCount,
    openings: facts?.openings[memberId] ?? 0,
    greetings: facts?.greetings[memberId] ?? 0,
  }))
  const weekend = days.reduce((sum, day) => sum + ([0, 6].includes(dayjs(day.date).day()) ? day.messageCount : 0), 0)
  return {
    year,
    language,
    topicsReady: !!monthlyTopics,
    words,
    timeFilter,
    hours,
    peakDay,
    peakHour,
    total,
    images,
    characters,
    months,
    weekend,
    longest,
    voices,
    firstId: facts?.firstId,
    mutualNights: facts?.mutualNights ?? [],
    nightReply: facts?.nightReply,
    conversation: facts?.conversation,
    wordMonths: facts?.wordMonths ?? [],
    firstDayCount: days[0].messageCount,
    lateDays: facts?.lateDays ?? [],
    peakMonth: months.reduce((best, m) => (m.count > best.count ? m : best)),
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

export function useAnnualReport(sessionId: string, year: Ref<number | undefined>, visible: Ref<boolean>) {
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
          sessionId,
          selected,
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
