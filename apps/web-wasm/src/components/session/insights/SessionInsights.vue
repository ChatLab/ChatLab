<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { SectionTabs } from '@/components/navigation'
import UserSelect from '@/components/common/UserSelect.vue'
import PrivateRelationshipView from '@/components/analysis/relationship/PrivateRelationshipView.vue'
import JourneyView from '@/components/analysis/journey/JourneyView.vue'
import TypeAnalysisView from '@/components/analysis/message/TypeAnalysisView.vue'
import TimeAnalysisView from '@/components/analysis/message/TimeAnalysisView.vue'
import { LanguagePreferenceTab, WordcloudTab } from '@/components/analysis/quotes'
import type { TimeFilter } from '@openchatlab/shared-types'
import type { AnalysisSession, MessageType } from '@/types/base'
import type { DailyActivity, HourlyActivity, MemberActivity } from '@/types/analysis'
import { InsightViewTransition } from '@/components/UI'
import GroupOverview from './GroupOverview.vue'
import PrivateOverview from './PrivateOverview.vue'

const GroupRelationshipGalaxyView = defineAsyncComponent(
  () => import('@/components/analysis/relationship/GroupRelationshipGalaxyView.vue')
)

const props = defineProps<{
  sessionId: string
  session: AnalysisSession
  memberActivity: MemberActivity[]
  messageTypes: Array<{ type: MessageType; count: number }>
  hourlyActivity: HourlyActivity[]
  dailyActivity: DailyActivity[]
  timeRange: { start: number; end: number } | null
  filteredMessageCount: number
  filteredMemberCount: number
  timeFilter?: TimeFilter
  mobileTab?: string
  mobileMemberId?: number | null
}>()

const { t } = useI18n()
const isPrivateChat = computed(() => props.session.type === 'private')
const activeSubTab = ref('overview')
const selectedMemberId = ref<number | null>(null)
const persistKey = computed(() => (isPrivateChat.value ? 'webWasmPrivateInsightsTab' : 'webWasmGroupInsightsTab'))
const subTabs = computed(() =>
  isPrivateChat.value
    ? [
        { id: 'overview', label: t('analysis.tabs.overview'), icon: 'i-heroicons-squares-2x2' },
        { id: 'relationship', label: t('analysis.subTabs.insights.relationship'), icon: 'i-heroicons-heart' },
        { id: 'journey', label: t('analysis.subTabs.insights.journey'), icon: 'i-heroicons-map' },
        { id: 'type-analysis', label: t('analysis.subTabs.insights.typeAnalysis'), icon: 'i-heroicons-chart-pie' },
        { id: 'time-analysis', label: t('analysis.subTabs.insights.timeAnalysis'), icon: 'i-heroicons-clock' },
        { id: 'topic', label: t('analysis.subTabs.insights.topic'), icon: 'i-heroicons-cloud' },
        {
          id: 'language-preference',
          label: t('analysis.subTabs.insights.languagePreference'),
          icon: 'i-heroicons-language',
        },
      ]
    : [
        { id: 'overview', label: t('analysis.tabs.overview'), icon: 'i-heroicons-squares-2x2' },
        { id: 'type-analysis', label: t('analysis.subTabs.insights.typeAnalysis'), icon: 'i-heroicons-chart-pie' },
        { id: 'time-analysis', label: t('analysis.subTabs.insights.timeAnalysis'), icon: 'i-heroicons-clock' },
        { id: 'topic', label: t('analysis.subTabs.insights.topic'), icon: 'i-heroicons-cloud' },
        { id: 'relationship', label: t('analysis.subTabs.insights.relationship'), icon: 'i-heroicons-heart' },
      ]
)
const viewTimeFilter = computed(() => ({
  ...props.timeFilter,
  memberId: props.mobileTab ? props.mobileMemberId : selectedMemberId.value,
}))
</script>

<template>
  <div class="flex h-full flex-col" :data-mobile-tab="mobileTab">
    <SectionTabs v-if="!mobileTab" v-model="activeSubTab" :items="subTabs" :persist-key="persistKey" class="shrink-0">
      <template #right>
        <UserSelect
          v-if="activeSubTab === 'type-analysis' || activeSubTab === 'time-analysis'"
          v-model="selectedMemberId"
          :session-id="props.sessionId"
        />
      </template>
    </SectionTabs>

    <div class="min-h-0 flex-1 overflow-auto">
      <InsightViewTransition :active-key="mobileTab || activeSubTab">
        <template #default="{ viewKey }">
          <PrivateOverview
            v-if="viewKey === 'overview' && isPrivateChat"
            :session="props.session"
            :member-activity="props.memberActivity"
            :message-types="props.messageTypes"
            :hourly-activity="props.hourlyActivity"
            :daily-activity="props.dailyActivity"
            :time-range="props.timeRange"
            :filtered-message-count="props.filteredMessageCount"
            :filtered-member-count="props.filteredMemberCount"
            :time-filter="props.timeFilter"
          />
          <GroupOverview
            v-else-if="viewKey === 'overview'"
            :session="props.session"
            :member-activity="props.memberActivity"
            :message-types="props.messageTypes"
            :hourly-activity="props.hourlyActivity"
            :daily-activity="props.dailyActivity"
            :time-range="props.timeRange"
            :filtered-message-count="props.filteredMessageCount"
            :filtered-member-count="props.filteredMemberCount"
            :time-filter="props.timeFilter"
          />
          <PrivateRelationshipView
            v-else-if="viewKey === 'relationship' && isPrivateChat"
            :session-id="props.sessionId"
            :time-filter="props.timeFilter"
          />
          <GroupRelationshipGalaxyView
            v-else-if="viewKey === 'relationship'"
            :session-id="props.sessionId"
            :time-filter="props.timeFilter"
            :fit-to-viewport="!!mobileTab"
          />
          <JourneyView
            v-else-if="viewKey === 'journey'"
            :session-id="props.sessionId"
            :time-filter="props.timeFilter"
            :time-range="props.timeRange"
          />
          <TypeAnalysisView
            v-else-if="viewKey === 'type-analysis'"
            :key="selectedMemberId ?? 'all'"
            :session-id="props.sessionId"
            :session-name="props.session.name"
            :time-filter="viewTimeFilter"
          />
          <TimeAnalysisView
            v-else-if="viewKey === 'time-analysis'"
            :key="selectedMemberId ?? 'all'"
            :session-id="props.sessionId"
            :session-name="props.session.name"
            :time-filter="viewTimeFilter"
          />
          <WordcloudTab
            v-else-if="viewKey === 'topic'"
            :session-id="props.sessionId"
            :time-filter="props.timeFilter"
            :show-shared-topics="isPrivateChat"
            :enable-node-nlp-features="false"
            :enable-record-navigation="false"
          />
          <LanguagePreferenceTab
            v-else-if="viewKey === 'language-preference'"
            :session-id="props.sessionId"
            :time-filter="props.timeFilter"
            :enable-record-navigation="false"
          />
        </template>
      </InsightViewTransition>
    </div>
  </div>
</template>

<style scoped>
/* Shared profile cards place fixed-width charts beside the text on wide screens. */
[data-mobile-tab] :deep([data-capturable-card] > .relative > .flex.gap-6) {
  flex-direction: column;
  align-items: stretch;
  gap: 1rem;
}
[data-mobile-tab] :deep([data-capturable-card] .items-baseline) {
  flex-wrap: wrap;
}
[data-mobile-tab] :deep([data-capturable-card] .text-5xl) {
  font-size: clamp(1.75rem, 9vw, 2.4rem);
}
[data-mobile-tab] :deep([data-capturable-card] .text-xl) {
  font-size: 1rem;
}
[data-mobile-tab] :deep([data-section-card] .whitespace-nowrap) {
  white-space: normal;
}
</style>
