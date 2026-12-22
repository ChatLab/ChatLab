<script setup lang="ts">
import { computed } from 'vue'
import dayjs from 'dayjs'
import { useDark, useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import type { EChartsOption } from 'echarts'
import logo from '@/assets/images/logo.svg'
import { EChart } from '@/components/charts'
import { ReportCard, ThemeCard } from '@/components/UI'
import { useOverviewStatistics, type UseOverviewStatisticsProps } from '@/composables/analysis/useOverviewStatistics'
import { useWeekdayActivity } from '@/composables/analysis/useWeekdayActivity'
import { resolveOverviewTimeRange } from '@/composables/analysis/overviewTimeRange'
import { formatDateRange } from '@/utils'
import OverviewDistribution from './OverviewDistribution.vue'

const props = defineProps<UseOverviewStatisticsProps & { timeFilter?: { memberId?: number | null } }>()
const { t, locale } = useI18n()
const isDark = useDark()
const compact = useMediaQuery('(max-width: 767px)')
const { weekdayActivity } = useWeekdayActivity({
  sessionId: () => props.session.id,
  timeFilter: () => props.timeFilter,
})
const {
  displayMessageCount,
  durationDays,
  activeDays,
  dailyAvgMessages,
  maxConsecutiveDays,
  peakHour,
  peakDay,
  peakWeekday,
  weekdayNames,
  weekdayVsWeekend,
  lateNightChat,
  activeRate,
  imageCount,
} = useOverviewStatistics(props, weekdayActivity)

const range = computed(() => resolveOverviewTimeRange(props.timeRange, props.timeFilter))
const dates = computed(() =>
  range.value ? formatDateRange(range.value.start, range.value.end, 'YYYY/MM/DD', ' – ') : ''
)
const characters = computed(() => props.dailyActivity.reduce((sum, day) => sum + day.characterCount, 0))
function messageCount(value: number) {
  return t('analysis.overview.statCards.messagesCount', { count: value.toLocaleString(locale.value) })
}

const summary = computed(() => [
  {
    label: t('analysis.overview.identity.totalCharacters'),
    value: characters.value.toLocaleString(locale.value, {
      notation: characters.value >= 10000 ? 'compact' : 'standard',
      maximumFractionDigits: 1,
    }),
  },
  {
    label: t('analysis.overview.identity.dailyAvgMessages'),
    value: dailyAvgMessages.value ? messageCount(dailyAvgMessages.value) : `< ${messageCount(1)}`,
  },
  {
    label: t('browser.analysis.streak'),
    value: t('analysis.overview.statCards.daysStreak', {
      count: maxConsecutiveDays.value.toLocaleString(locale.value),
    }),
  },
])

const hourLabel = (hour: number) => t('browser.analysis.hourValue', { hour: String(hour).padStart(2, '0') })
const peakPosition = computed(() => (((peakHour.value?.hour ?? 0) + 0.5) / 24) * 100 + '%')
const hours = computed<EChartsOption>(() => ({
  animation: false,
  grid: { left: 0, right: 0, top: 1, bottom: 0 },
  tooltip: {
    trigger: 'axis',
    confine: true,
    axisPointer: { type: 'shadow' },
    formatter: (params) => {
      const { dataIndex } = Array.isArray(params) ? params[0] : params
      const { hour, messageCount } = props.hourlyActivity[dataIndex]
      return t('browser.analysis.hourTooltip', {
        hour: String(hour).padStart(2, '0'),
        count: messageCount.toLocaleString(locale.value),
      })
    },
  },
  xAxis: { type: 'category', show: false, data: props.hourlyActivity.map((item) => item.hour) },
  yAxis: { type: 'value', show: false, max: 'dataMax' },
  series: [
    {
      type: 'bar',
      barWidth: '70%',
      itemStyle: { borderRadius: [4, 4, 0, 0] },
      data: props.hourlyActivity.map(({ hour, messageCount }) => ({
        value: messageCount,
        itemStyle: { color: hour === peakHour.value?.hour ? '#ee4567' : isDark.value ? '#a34557' : '#faa7b4' },
      })),
    },
  ],
}))

const calendar = computed(() => {
  const months: string[] = []
  const cells: [number, number, number][] = []
  if (!range.value) return { months, cells }
  const counts = new Map(props.dailyActivity.map((day) => [day.date, day.messageCount]))
  const end = dayjs.unix(range.value.end)
  for (let date = dayjs.unix(range.value.start).startOf('day'); date <= end; date = date.add(1, 'day')) {
    const month = date.format('YYYY/MM')
    if (months.at(-1) !== month) months.push(month)
    cells.push([date.date() - 1, months.length - 1, counts.get(date.format('YYYY-MM-DD')) ?? 0])
  }
  return { months, cells }
})
const calendarColors = computed(() =>
  isDark.value
    ? ['#343438', '#633541', '#a34557', '#ee4567', '#faa7b4']
    : ['#edf0f3', '#fee5e8', '#faa7b4', '#f7758c', '#de335e']
)
const calendarOption = computed<EChartsOption>(() => {
  const { months, cells } = calendar.value
  const labelColor = isDark.value ? '#a1a1aa' : '#6b7280'
  return {
    animation: false,
    grid: { left: compact.value && months.length <= 12 ? 26 : 54, right: 4, top: 24, bottom: 0 },
    tooltip: {
      confine: true,
      formatter: (params) => {
        const [day, month, count] = cells[Array.isArray(params) ? params[0].dataIndex : params.dataIndex]
        const date = `${months[month]}/${String(day + 1).padStart(2, '0')}`
        return `${date} · ${t('browser.sessions.messages', { count: count.toLocaleString(locale.value) }, count)}`
      },
    },
    xAxis: {
      type: 'category',
      position: 'top',
      data: Array.from({ length: 31 }, (_, i) => i + 1),
      axisLabel: {
        color: labelColor,
        fontSize: 11,
        interval: (i) => [1, 5, 10, 15, 20, 25, 31].includes(i + 1),
      },
      axisTick: { show: false },
      axisLine: { show: false },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: months,
      axisLabel: {
        color: labelColor,
        fontSize: 11,
        interval: 0,
        formatter: (month: string) => (compact.value && months.length <= 12 ? month.slice(5) : month),
      },
      axisTick: { show: false },
      axisLine: { show: false },
    },
    visualMap: {
      show: false,
      // Keep days without messages outside the activity color scale.
      unboundedRange: false,
      min: 1,
      max: peakDay.value?.messageCount,
      inRange: { color: calendarColors.value.slice(1) },
      outOfRange: { color: calendarColors.value[0] },
    },
    series: [
      {
        type: 'heatmap',
        data: cells,
        itemStyle: { borderWidth: 2, borderColor: isDark.value ? '#1f1f1f' : '#fff', borderRadius: 3 },
      },
    ],
  }
})

const mobileStats = computed(() => [
  {
    label: t('analysis.overview.identity.totalMessages'),
    value: displayMessageCount.value.toLocaleString(locale.value),
  },
  { label: t('analysis.overview.identity.activeDays'), value: activeDays.value.toLocaleString(locale.value) },
  {
    label: t('browser.analysis.streak'),
    value: maxConsecutiveDays.value.toLocaleString(locale.value, { style: 'unit', unit: 'day', unitDisplay: 'long' }),
  },
])
const monthly = computed(() => {
  const { months, cells } = calendar.value
  const totals = months.map((label) => ({ label, count: 0 }))
  for (const [, month, count] of cells) totals[month].count += count
  return totals
})
const details = computed(() => [
  ...(compact.value ? summary.value.slice(0, 2) : []),
  { label: t('analysis.overview.statCards.activityRate'), value: activeRate.value ? activeRate.value + '%' : '< 1%' },
  {
    label: t('analysis.overview.statCards.imageMessages'),
    value: t('analysis.overview.statCards.imagesCount', { count: imageCount.value.toLocaleString(locale.value) }),
  },
  {
    label: t('analysis.overview.statCards.mostActiveWeekday'),
    value: peakWeekday.value
      ? `${weekdayNames.value[peakWeekday.value.weekday - 1]} · ${messageCount(peakWeekday.value.messageCount)}`
      : '–',
  },
  { label: t('analysis.overview.statCards.weekendRatio'), value: weekdayVsWeekend.value.weekend + '%' },
  {
    label: t('analysis.overview.statCards.lateNightChat') + ' (00:00–05:00)',
    value: `${messageCount(lateNightChat.value.count)} · ${lateNightChat.value.ratio}%`,
  },
])
</script>

<template>
  <div v-if="compact" class="px-[5%] pt-1 text-gray-900 dark:text-white">
    <p class="text-xs tabular-nums text-muted">{{ dates }}</p>
    <dl v-if="peakDay" class="mt-2 grid grid-cols-[1.25fr_1fr_1fr] gap-2">
      <div v-for="item in mobileStats" :key="item.label" class="flex min-w-0 flex-col justify-between">
        <dt class="text-[13px] text-gray-500 dark:text-gray-400">{{ item.label }}</dt>
        <dd class="text-[clamp(20px,6.7vw,28px)] font-bold tracking-tight tabular-nums wrap-anywhere">
          {{ item.value }}
        </dd>
      </div>
    </dl>
    <p v-else class="mt-6 text-sm text-muted">{{ t('browser.analysis.emptyRange') }}</p>
  </div>
  <ReportCard v-else :capturable="false" class="@container">
    <div class="relative p-5 text-gray-900 @2xl:px-8 @2xl:py-6 dark:text-white">
      <template v-if="peakHour?.messageCount">
        <div class="grid items-center gap-4 @2xl:grid-cols-[2fr_3fr] @2xl:gap-10">
          <div class="min-w-0">
            <i18n-t
              keypath="browser.sessions.messages"
              :plural="displayMessageCount"
              tag="h2"
              scope="global"
              class="text-sm font-medium"
            >
              <template #count>
                <strong class="text-[2.625rem] leading-tight font-bold tabular-nums wrap-anywhere @2xl:text-5xl">
                  {{ displayMessageCount.toLocaleString(locale) }}
                </strong>
              </template>
            </i18n-t>
            <p class="mt-1.5 text-sm text-gray-600 dark:text-gray-300">
              {{
                t('browser.analysis.activeDays', {
                  days: durationDays.toLocaleString(locale),
                  active: activeDays.toLocaleString(locale),
                })
              }}
            </p>
          </div>
          <figure class="min-w-0">
            <figcaption class="text-sm font-semibold">
              {{
                t('browser.analysis.busiestHour', {
                  start: hourLabel(peakHour.hour),
                  end: hourLabel(peakHour.hour + 1),
                })
              }}
            </figcaption>
            <div class="relative mt-2 pt-8">
              <span
                class="peak-bubble absolute top-0 whitespace-nowrap rounded-lg bg-primary-600 px-2 py-1 text-xs font-semibold tabular-nums text-white"
                :style="{ '--peak': peakPosition }"
              >
                {{ messageCount(peakHour.messageCount) }}
              </span>
              <EChart :option="hours" :height="88" />
            </div>
            <div class="relative mt-1.5 h-4 text-[11px] tabular-nums text-gray-500 dark:text-gray-400">
              <span
                v-for="hour in [0, 6, 12, 18, 24]"
                :key="hour"
                class="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full"
                :style="{ left: (hour / 24) * 100 + '%' }"
              >
                {{ hourLabel(hour) }}
              </span>
            </div>
          </figure>
        </div>
        <dl class="mt-4 grid grid-cols-3 gap-2 border-t border-gray-900/10 pt-4 dark:border-white/10">
          <div v-for="item in summary" :key="item.label" class="flex flex-col justify-between text-center">
            <dt class="text-xs text-gray-500 dark:text-gray-400">{{ item.label }}</dt>
            <dd class="mt-1 text-base font-semibold tabular-nums wrap-anywhere @2xl:text-xl">{{ item.value }}</dd>
          </div>
        </dl>
      </template>
      <p v-else class="text-sm text-gray-500 dark:text-gray-400">{{ t('browser.analysis.emptyRange') }}</p>
      <div
        class="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-900/10 pt-4 dark:border-white/10"
      >
        <div class="min-w-0">
          <p class="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold wrap-anywhere">
            <span>{{ session.name }}</span>
            <span class="text-xs font-normal text-gray-500 dark:text-gray-400">
              {{ session.platform.toUpperCase() }}
              {{ t(session.type === 'group' ? 'browser.sessions.group' : 'browser.sessions.private') }}
            </span>
          </p>
          <p class="mt-1 text-xs tabular-nums text-gray-500 dark:text-gray-400">{{ dates }}</p>
        </div>
        <span class="flex shrink-0 items-center gap-1 text-sm font-bold">
          <img :src="logo" alt="" class="size-5" />
          ChatLab
        </span>
      </div>
    </div>
  </ReportCard>

  <ThemeCard v-if="peakDay?.messageCount" class="@container max-md:contents">
    <div class="grid items-start gap-5 p-5 max-md:contents @2xl:grid-cols-[3fr_2fr] @2xl:gap-10 @2xl:px-8 @2xl:py-6">
      <div class="min-w-0 max-md:mx-[5%]">
        <div class="flex flex-wrap items-center justify-between gap-1">
          <h3 class="font-semibold text-gray-900 dark:text-white">{{ t('views.message.calendarHeatmap') }}</h3>
          <div class="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400">
            0
            <span
              v-for="color in calendarColors"
              :key="color"
              class="size-2 rounded-xs"
              :style="{ backgroundColor: color }"
            />
            {{ messageCount(peakDay.messageCount) }}
          </div>
        </div>
        <p class="mt-1 text-sm text-gray-600 dark:text-gray-300">
          {{
            t(
              'browser.analysis.busiestDay',
              {
                date: peakDay.date.replaceAll('-', '/'),
                count: peakDay.messageCount.toLocaleString(locale),
              },
              peakDay.messageCount
            )
          }}
        </p>
        <div class="mt-3">
          <EChart :option="calendarOption" :height="calendar.months.length * 13 + 24" />
        </div>
      </div>
      <OverviewDistribution
        v-if="compact && timeFilter?.memberId"
        class="mx-[5%]"
        :title="t('views.message.monthlyDistribution')"
        :items="monthly"
      />
      <dl class="max-md:order-1 max-md:mx-[5%] divide-y divide-gray-100 text-sm dark:divide-white/5">
        <div
          v-for="item in details"
          :key="item.label"
          class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3"
        >
          <dt class="text-gray-500 dark:text-gray-400">{{ item.label }}</dt>
          <dd class="font-semibold tabular-nums text-gray-900 dark:text-white">{{ item.value }}</dd>
        </div>
      </dl>
    </div>
  </ThemeCard>
</template>

<style scoped>
.peak-bubble {
  left: var(--peak);
  transform: translateX(calc(-1 * var(--peak)));
}

.peak-bubble::after {
  content: '';
  position: absolute;
  top: 100%;
  left: clamp(6px, var(--peak), 100% - 6px);
  transform: translateX(-50%);
  border: 5px solid transparent;
  border-top-color: var(--ui-color-primary-600);
}
</style>
