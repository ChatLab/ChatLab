<script setup lang="ts">
import { computed } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { ProgressBar } from '@/components/charts'
import { SectionCard } from '@/components/UI'

const props = defineProps<{
  title: string
  items: { label: string; count: number }[]
}>()
const { t, locale } = useI18n()
const compact = useMediaQuery('(max-width: 767px)')
const rows = computed(() => {
  const total = props.items.reduce((sum, item) => sum + item.count, 0)
  if (!total) return []
  const percent = new Intl.NumberFormat(locale.value, { style: 'percent', maximumFractionDigits: 1 })
  return props.items.map(({ label, count }) => ({
    label,
    value: count.toLocaleString(locale.value),
    count: t('analysis.overview.statCards.messagesCount', { count: count.toLocaleString(locale.value) }),
    percentage: (count / total) * 100,
    share: count > 0 && count / total < 0.001 ? `< ${percent.format(0.001)}` : percent.format(count / total),
  }))
})
</script>

<template>
  <section v-if="rows.length && compact" class="border-t border-gray-100 pt-4 dark:border-white/10">
    <h3 class="mb-1 font-semibold text-gray-900 dark:text-white">{{ title }}</h3>
    <ul class="text-sm tabular-nums">
      <li v-for="(row, index) in rows" :key="index" class="flex min-h-10 items-center gap-2">
        <span class="w-[4.8em] shrink-0 truncate" :title="row.label">{{ row.label }}</span>
        <span class="h-[7px] min-w-0 flex-1 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
          <span class="block h-full rounded-full bg-primary-500" :style="{ width: row.percentage + '%' }" />
        </span>
        <strong class="min-w-12 text-right font-semibold">{{ row.value }}</strong>
        <span class="min-w-12 text-right text-xs text-muted">{{ row.share }}</span>
      </li>
    </ul>
  </section>
  <SectionCard
    v-else-if="rows.length"
    :title="title"
    :capturable="false"
    :show-divider="false"
    class="[&_p]:whitespace-normal"
  >
    <ul class="space-y-3 px-5 pt-1 pb-5">
      <li v-for="(row, index) in rows" :key="index">
        <div class="mb-1.5 flex items-baseline gap-2 text-sm tabular-nums">
          <span class="min-w-0 flex-1 wrap-anywhere text-gray-900 dark:text-white">{{ row.label }}</span>
          <span class="text-xs text-gray-500 dark:text-gray-400">{{ row.count }}</span>
          <span class="min-w-13 text-right font-semibold text-gray-900 dark:text-white">{{ row.share }}</span>
        </div>
        <ProgressBar
          :percentage="row.percentage"
          :height="5"
          color="from-primary-400 to-primary-500"
          :animated="false"
        />
      </li>
    </ul>
  </SectionCard>
</template>
