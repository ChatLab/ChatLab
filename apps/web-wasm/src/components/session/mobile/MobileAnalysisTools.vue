<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { SectionTabs } from '@/components/navigation'
import UserSelect from '@/components/common/UserSelect.vue'
import type { TimeRangeValue } from '@/components/common/TimeSelect.vue'

const props = defineProps<{
  sessionId: string
  isPrivate: boolean
  unlocked: boolean
  timeRange: TimeRangeValue | null
}>()
const tab = defineModel<string>('tab', { required: true })
const member = defineModel<number | null>('member', { required: true })
const { t } = useI18n()
const expanded = ref(false)
const items = computed(() => [
  { id: 'overview', label: t('analysis.tabs.overview') },
  ...(props.unlocked ? [{ id: 'achievements', label: t('browser.achievements.title') }] : []),
  { id: 'time-analysis', label: t('analysis.subTabs.insights.timeAnalysis') },
  { id: 'topic', label: t('analysis.subTabs.insights.topic') },
  { id: 'type-analysis', label: t('analysis.subTabs.insights.typeAnalysis') },
  { id: 'relationship', label: t('analysis.subTabs.insights.relationship') },
  ...(props.isPrivate
    ? [
        { id: 'journey', label: t('analysis.subTabs.insights.journey') },
        { id: 'language-preference', label: t('analysis.subTabs.insights.languagePreference') },
      ]
    : [{ id: 'ranking', label: t('analysis.tabs.ranking') }]),
])
const showMember = computed(() => ['overview', 'type-analysis', 'time-analysis'].includes(tab.value))
const period = computed(() => {
  const state = props.timeRange?.state
  if (state?.mode === 'quarter') return `${state.quarterYear} Q${state.quarter}`
  if (state?.mode === 'custom') return t('common.timeSelect.mode.custom')
  if (props.timeRange?.isFullRange) return t('common.timeSelect.recent.all')
  return props.timeRange?.displayLabel || t('analysis.filter.timeRange')
})
</script>

<template>
  <div class="shrink-0 bg-white dark:bg-page-dark">
    <SectionTabs v-model="tab" :items="items" class="modules" @change="expanded = false" />
    <div
      v-show="tab !== 'achievements'"
      class="grid items-center gap-2 px-[5%] pt-2.5 pb-2"
      :class="{ 'grid-cols-2': showMember }"
    >
      <button
        type="button"
        class="flex h-11 min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-gray-100/80 px-2.5 text-sm font-medium text-gray-900 dark:bg-white/5 dark:text-white"
        :aria-label="timeRange?.displayLabel"
        :aria-expanded="expanded"
        aria-controls="session-time-filter"
        @click="expanded = !expanded"
      >
        <UIcon name="i-heroicons-calendar-days" class="size-[17px] shrink-0 text-muted" />
        <span class="truncate">{{ period }}</span>
        <UIcon name="i-heroicons-chevron-down" class="ml-auto size-4 shrink-0" :class="{ 'rotate-180': expanded }" />
      </button>
      <UserSelect
        v-if="showMember"
        v-model="member"
        :session-id="sessionId"
        icon="i-heroicons-user"
        class="h-11 w-full min-w-0 max-w-full rounded-xl bg-gray-100/80 px-3 font-medium ring-0 dark:bg-white/5"
      />
    </div>
    <div v-show="expanded && tab !== 'achievements'" id="session-time-filter" class="px-[5%] pt-1 pb-3">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.modules {
  padding: 0 2vw;
  flex-wrap: nowrap;
  scrollbar-width: none;
  border-bottom: 1px solid light-dark(#ede8ec, #3b384a);
}
.modules :deep(> div) {
  min-width: 100%;
  gap: 0;
  padding-bottom: 0;
}
.modules :deep(button) {
  flex: 1 0 auto;
  font-size: 14px;
  justify-content: center;
  min-height: 44px;
  padding: 0 7px;
}
.modules :deep(button + div) {
  height: 3px !important;
  border-radius: 3px;
  scale: 0.5 1;
}
</style>
