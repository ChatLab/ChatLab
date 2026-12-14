<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { SectionCard } from '@/components/UI'
import { EChartLine } from '@/components/charts'
import { useDailyTrend } from '@/composables/analysis/useDailyTrend'
import type { DailyActivity } from '@/types/analysis'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    dailyActivity: DailyActivity[]
    capturable?: boolean
  }>(),
  {
    capturable: true,
  }
)
const { dailyChartData, metric } = useDailyTrend(() => props.dailyActivity)
const options = computed<{ value: typeof metric.value; label: string }[]>(() => [
  { value: 'messageCount', label: t('analysis.overview.dailyTrend.all') },
  { value: 'textCount', label: t('common.messageType.text') },
  { value: 'imageCount', label: t('common.messageType.image') },
  { value: 'emojiCount', label: t('analysis.overview.dailyTrend.stickers') },
])
</script>

<template>
  <SectionCard
    v-if="dailyActivity.length > 0"
    :title="t('analysis.overview.dailyTrend.title')"
    :capturable="capturable"
    :show-divider="false"
  >
    <template #headerRight>
      <USelect
        v-model="metric"
        :items="options"
        size="xs"
        class="w-24"
        :aria-label="t('analysis.overview.dailyTrend.title')"
      />
    </template>
    <div class="p-3 sm:p-5">
      <EChartLine :data="dailyChartData" :height="288" />
    </div>
  </SectionCard>
</template>
