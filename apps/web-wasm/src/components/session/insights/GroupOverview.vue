<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import DailyTrendCard from '@/components/analysis/Overview/DailyTrendCard.vue'
import OverviewReport from './OverviewReport.vue'
import OverviewDistribution from './OverviewDistribution.vue'
import type { DailyActivity, HourlyActivity, MemberActivity } from '@/types/analysis'
import { getMessageTypeName, type AnalysisSession, type MessageType } from '@/types/base'

const { t } = useI18n()

const props = defineProps<{
  session: AnalysisSession
  memberActivity: MemberActivity[]
  messageTypes: Array<{ type: MessageType; count: number }>
  hourlyActivity: HourlyActivity[]
  dailyActivity: DailyActivity[]
  timeRange: { start: number; end: number } | null
  filteredMessageCount: number
  filteredMemberCount: number
  timeFilter?: { startTs?: number; endTs?: number; memberId?: number | null }
}>()

const types = computed(() =>
  props.messageTypes.map(({ type, count }) => ({ label: getMessageTypeName(type, t), count }))
)

const members = computed(() => {
  const sortedMembers = [...props.memberActivity].sort((left, right) => right.messageCount - left.messageCount)
  const topMembers = sortedMembers.slice(0, 10).map((member) => ({ label: member.name, count: member.messageCount }))
  const otherMessageCount = sortedMembers.slice(10).reduce((total, member) => total + member.messageCount, 0)
  if (otherMessageCount > 0) topMembers.push({ label: t('analysis.overview.others'), count: otherMessageCount })
  return topMembers
})
</script>

<template>
  <div
    class="main-content mx-auto max-w-[920px] max-md:flex max-md:flex-col max-md:gap-4 max-md:bg-white max-md:pb-6 md:space-y-6 md:p-6 dark:max-md:bg-page-dark"
  >
    <OverviewReport
      :session="session"
      :daily-activity="dailyActivity"
      :message-types="messageTypes"
      :hourly-activity="hourlyActivity"
      :time-range="timeRange"
      :filtered-message-count="filteredMessageCount"
      :filtered-member-count="filteredMemberCount"
      :time-filter="timeFilter"
    />

    <div v-if="filteredMessageCount" class="grid items-start gap-4 max-md:mx-[5%] lg:grid-cols-2">
      <OverviewDistribution :title="t('analysis.overview.messageTypeDistribution')" :items="types" />
      <OverviewDistribution
        v-if="!timeFilter?.memberId"
        class="max-md:order-first"
        :title="t('analysis.overview.memberDistribution')"
        :items="members"
      />
    </div>

    <DailyTrendCard
      :daily-activity="dailyActivity"
      :capturable="false"
      class="max-md:order-2 max-md:rounded-none max-md:border-0 max-md:shadow-none [&_p]:whitespace-normal"
    />
  </div>
</template>
