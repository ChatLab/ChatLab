import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { LocaleType } from '@/i18n'
import { useDataService } from '@/services'

async function readYear(sessionId: string, year: number) {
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
  const total = days.reduce((sum, day) => sum + day.messageCount, 0)
  const images = days.reduce((sum, day) => sum + day.imageCount, 0)
  const weekend = days.reduce((sum, day) => sum + ([0, 6].includes(dayjs(day.date).day()) ? day.messageCount : 0), 0)
  return {
    year,
    timeFilter,
    hours,
    peakDay,
    peakHour,
    total,
    images,
    weekend,
    activeDays: days.length,
    first: days[0].date,
    last: days[days.length - 1].date,
    memberCount: members.length,
    participantCount: participants.length,
    names: participants.slice(0, 8).map((member) => member.name),
  }
}

export function useAnnualReport(
  sessionId: string,
  year: Ref<number | undefined>,
  page: Ref<number>,
  visible: Ref<boolean>
) {
  const { locale } = useI18n()
  const years = ref<number[]>([])
  const report = shallowRef<Awaited<ReturnType<typeof readYear>>>(null)
  const failed = ref(false)
  const loading = ref(true)
  const retry = ref(0)
  const words = shallowRef<{ word: string; count: number }[] | null>(null)

  // An analysis filter change can invalidate an in-flight Worker request. Resume unfinished reads on return.
  watch(
    [visible, year, retry],
    async ([show, selected], _, onCleanup) => {
      if (!show || (report.value && report.value.year === selected)) return
      let stale = false
      onCleanup(() => {
        stale = true
      })
      failed.value = false
      loading.value = true
      report.value = null
      words.value = null
      try {
        if (!years.value.length) {
          const activity = await useDataService().getYearlyActivity(sessionId)
          if (stale) return
          years.value = activity.map((item) => item.year).sort((a, b) => b - a)
        }
        if (!years.value.length) return
        if (!selected || !years.value.includes(selected)) {
          year.value = years.value[0]
          return
        }
        const data = await readYear(sessionId, selected)
        if (!stale) report.value = data
      } catch (error) {
        if (!stale) {
          failed.value = true
          console.error('Failed to load annual report', error)
        }
      } finally {
        if (!stale) loading.value = false
      }
    },
    { immediate: true }
  )

  // Tokenization reads message bodies. Defer it until the reader approaches the topic page.
  const showTopics = computed(() => visible.value && page.value >= 1)
  watch([showTopics, report, locale], async ([show, annual, language], previous, onCleanup) => {
    if (language !== previous[2]) words.value = null
    if (!show || !annual || words.value) return
    let stale = false
    onCleanup(() => {
      stale = true
    })
    try {
      const result = await useDataService().getWordFrequency(sessionId, {
        locale: language as LocaleType,
        timeFilter: annual.timeFilter,
        topN: 2,
      })
      if (!stale) words.value = result.words
    } catch (error) {
      if (!stale) {
        console.warn('Annual report word frequency unavailable', error)
        words.value = []
      }
    }
  })
  return { years, report, loading, failed, words, retry }
}
