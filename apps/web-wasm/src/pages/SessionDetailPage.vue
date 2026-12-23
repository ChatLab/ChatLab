<script lang="ts">
// Match the lifetime of useTimeSelect's per-session cache. Keep navigation state only.
interface MobileSessionState {
  year?: number
  tab: string
  memberId: number | null
  hasTimeFilter?: boolean
}
const mobileSessions = new Map<string, MobileSessionState>()
</script>

<script setup lang="ts">
import { computed, defineAsyncComponent, provide, reactive, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { LoadingDots, LoadingState } from '@/components/UI'
import MobileSessionHeader from '../components/session/mobile/MobileSessionHeader.vue'
import MobileAnalysisTools from '../components/session/mobile/MobileAnalysisTools.vue'
import TimeSelect from '@/components/common/TimeSelect.vue'
import SessionAnalysisHeader from '@/components/layout/session/SessionAnalysisHeader.vue'
import RankingView from '@/components/analysis/ranking/RankingView.vue'
import { useSessionAnalysisPageBase } from '@/composables'
import { useSessionStore } from '@/stores/session'
import SessionInsights from '../components/session/insights/SessionInsights.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const MobileReport = defineAsyncComponent(() => import('../components/session/mobile/MobileReport.vue'))
const isMobile = useMediaQuery('(max-width: 767px)')
const sessionId = String(route.params.id)
const saved = mobileSessions.get(sessionId)
const mobile = reactive<MobileSessionState>(saved ?? { tab: 'overview', memberId: null })
const playing = ref(false)
const analysis = computed({
  get: () => route.query.view !== 'report',
  set: (value: boolean) => {
    // A restored report URL must not automatically reveal private messages.
    if (!value) playing.value = true
    void router.replace({ query: { ...route.query, view: value ? 'analysis' : 'report' } })
  },
})
const showReport = computed(() => isMobile.value && !analysis.value)
const analysisMounted = ref(false)
watch(
  showReport,
  (show) => {
    if (!show) {
      analysisMounted.value = true
      playing.value = false
    }
  },
  { immediate: true }
)
watch(
  isMobile,
  (narrow) => {
    if (narrow) mobileSessions.set(sessionId, mobile)
  },
  { immediate: true }
)
const overviewMemberId = computed(() => (isMobile.value ? mobile.memberId : null))
const sessionStore = useSessionStore()

const tabs = computed(() => [
  { id: 'insights', labelKey: 'analysis.tabs.insights', icon: 'i-heroicons-presentation-chart-bar' },
  ...(route.name === 'group-chat'
    ? [{ id: 'ranking', labelKey: 'analysis.tabs.ranking', icon: 'i-heroicons-trophy' }]
    : []),
])

const {
  currentSessionId,
  activeTab,
  isLoading,
  isInitialLoad,
  isSessionSwitching,
  session,
  memberActivity,
  hourlyActivity,
  dailyActivity,
  messageTypes,
  timeRangeValue,
  fullTimeRange,
  timeFilter,
  rankingFilter,
  overviewFilter,
  initialTimeState,
  timeSelectVersion,
  handleTimeRangeInitialized,
} = useSessionAnalysisPageBase({
  route,
  router,
  overviewMemberId,
  defaultTab: isMobile.value && mobile.tab === 'ranking' ? 'ranking' : 'insights',
  validTabIds: ['insights', 'ranking'],
})

provide('session-switch-loading', isSessionSwitching)

const mobileTab = computed({
  get: () => (activeTab.value === 'ranking' ? 'ranking' : mobile.tab),
  set: (value: string) => {
    mobile.tab = value
    activeTab.value = value === 'ranking' ? 'ranking' : 'insights'
  },
})
const mobileTimeState = computed(() =>
  route.query.timeMode || mobile.hasTimeFilter ? initialTimeState.value : { mode: 'year' as const, year: mobile.year }
)
watch(timeRangeValue, (range) => {
  if (range) mobile.hasTimeFilter = true
  if (isMobile.value && range?.state.mode === 'year') mobile.year = range.state.year
})

watch(
  [() => route.name, activeTab],
  ([routeName, tab]) => {
    if (routeName !== 'group-chat' && tab === 'ranking') activeTab.value = 'insights'
  },
  { immediate: true }
)

const isPrivateChat = computed(() => session.value?.type === 'private')
const filteredMessageCount = computed(() =>
  memberActivity.value.reduce((total, member) => total + member.messageCount, 0)
)
const filteredMemberCount = computed(() => memberActivity.value.filter((member) => member.messageCount > 0).length)
const otherMemberAvatar = computed(() => {
  if (!session.value) return null
  if (session.value.memberAvatar) return session.value.memberAvatar
  if (memberActivity.value.length === 0) return null

  if (session.value.ownerId) {
    const otherMember = memberActivity.value.find((member) => member.platformId !== session.value?.ownerId)
    if (otherMember?.avatar) return otherMember.avatar
  }

  return memberActivity.value.find((member) => member.name === session.value?.name)?.avatar ?? null
})
const loadErrorText = computed(() =>
  t(route.name === 'private-chat' ? 'analysis.privateChat.loadError' : 'analysis.groupChat.loadError')
)

// A cross-tab deletion removes an existing entity. A missing or failed detail alone does not.
watch(
  () => sessionStore.getSessionById(currentSessionId.value),
  (current, previous) => {
    if (!current && previous && previous.id === currentSessionId.value) void router.replace('/')
  }
)
</script>

<template>
  <div class="relative flex h-full flex-col md:pt-4 dark:bg-page-dark">
    <div
      v-if="isSessionSwitching && (!showReport || !session)"
      data-testid="session-switch-loading"
      class="absolute inset-0 z-20 flex cursor-wait items-center justify-center bg-page-bg dark:bg-page-dark"
      :style="{ paddingTop: 'var(--titlebar-area-height)' }"
      role="status"
      aria-live="polite"
      :aria-label="t('common.loading')"
    >
      <LoadingDots />
    </div>

    <template v-if="session">
      <MobileSessionHeader v-if="isMobile" v-model:analysis="analysis" :session="session" />
      <MobileReport
        v-if="isMobile && session.id === sessionId"
        v-model:playing="playing"
        v-model:year="mobile.year"
        :session="session"
        :visible="showReport"
      />

      <!-- Only mount filters for the session that owns this route during page transitions. -->
      <div
        v-if="analysisMounted && currentSessionId === sessionId && session.id === sessionId"
        class="flex min-h-0 flex-1 flex-col"
        :class="{ 'invisible opacity-0': showReport }"
        :inert="showReport"
      >
        <MobileAnalysisTools
          v-if="isMobile"
          v-model:tab="mobileTab"
          v-model:member="mobile.memberId"
          :session-id="session.id"
          :is-private="isPrivateChat"
          :time-range="timeRangeValue"
        >
          <TimeSelect
            :key="timeSelectVersion"
            v-model="timeRangeValue"
            :session-id="session.id"
            :initial-state="timeRangeValue?.state ?? mobileTimeState"
            size="sm"
            class="flex-wrap"
            @update:full-range="fullTimeRange = $event"
            @initialization-complete="handleTimeRangeInitialized"
          />
        </MobileAnalysisTools>
        <SessionAnalysisHeader
          v-else
          v-model:active-tab="activeTab"
          v-model:time-range-value="timeRangeValue"
          :title="session.name"
          :avatar="isPrivateChat ? otherMemberAvatar : session.groupAvatar"
          :icon="isPrivateChat ? 'i-heroicons-user' : 'i-heroicons-chat-bubble-left-right'"
          :icon-class="
            isPrivateChat
              ? 'bg-pink-600 text-white dark:bg-pink-500 dark:text-white'
              : 'bg-primary-600 text-white dark:bg-primary-500 dark:text-white'
          "
          :tabs="tabs"
          :current-session-id="currentSessionId"
          :time-select-version="timeSelectVersion"
          :initial-time-state="timeRangeValue?.state ?? initialTimeState"
          :show-session-actions="false"
          @update:full-range="fullTimeRange = $event"
          @time-range-initialized="handleTimeRangeInitialized"
        />

        <div
          v-if="!isSessionSwitching || timeRangeValue"
          class="relative min-h-0 flex-1"
          :class="activeTab === 'ranking' ? 'overflow-hidden' : 'overflow-y-auto'"
        >
          <LoadingState v-if="isLoading && !isSessionSwitching" variant="overlay" :text="t('common.loading')" />

          <SessionInsights
            v-if="activeTab === 'insights'"
            :key="'insights-' + currentSessionId"
            :session-id="currentSessionId!"
            :session="session"
            :member-activity="memberActivity"
            :message-types="messageTypes"
            :hourly-activity="hourlyActivity"
            :daily-activity="dailyActivity"
            :time-range="fullTimeRange"
            :filtered-message-count="filteredMessageCount"
            :filtered-member-count="filteredMemberCount"
            :time-filter="isMobile && mobile.tab === 'overview' ? overviewFilter : timeFilter"
            :mobile-tab="isMobile ? mobile.tab : undefined"
            :mobile-member-id="mobile.memberId"
          />

          <RankingView
            v-else-if="activeTab === 'ranking' && rankingFilter"
            :key="'ranking-' + currentSessionId"
            :session-id="currentSessionId!"
            :time-filter="rankingFilter"
            :visible-tab-ids="['interaction', 'proximity']"
          />
        </div>
      </div>
    </template>

    <div v-else-if="!isInitialLoad" class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p class="text-sm text-gray-500 dark:text-gray-400">{{ loadErrorText }}</p>
      <UButton size="sm" variant="soft" to="/">{{ t('common.back') }}</UButton>
    </div>
  </div>
</template>
