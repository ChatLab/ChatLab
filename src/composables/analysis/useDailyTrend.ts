import { computed, ref, toValue, type MaybeRefOrGetter } from 'vue'
import type { DailyActivity } from '@/types/analysis'
import type { EChartLineData } from '@/components/charts'

type DailyMetric = 'messageCount' | 'textCount' | 'imageCount' | 'emojiCount'

/** Keep daily counts exact; EChartLine handles zooming over long ranges. */
export function useDailyTrend(source: MaybeRefOrGetter<DailyActivity[]>) {
  const metric = ref<DailyMetric>('messageCount')
  const dailyChartData = computed<EChartLineData>(() => {
    const days = toValue(source)
    const multiYear = days[0]?.date.slice(0, 4) !== days.at(-1)?.date.slice(0, 4)
    return {
      labels: days.map(({ date }) => date.slice(multiYear ? 0 : 5).replaceAll('-', '/')),
      values: days.map((day) => day[metric.value]),
    }
  })
  return { dailyChartData, metric }
}
