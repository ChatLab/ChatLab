<script setup lang="ts">
import { ref, computed, defineAsyncComponent, provide } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import MoreTab from '@/components/analysis/MoreTab.vue'
import MemoryTab from '@/components/analysis/MemoryTab.vue'
import { ChatExplorer } from '@/components/AIChat'
import PrivateChatInsights from './components/insights/PrivateChatInsights.vue'
import MemberList from '@/components/common/member/MemberList.vue'
import SessionAnalysisHeader from '@/components/layout/session/SessionAnalysisHeader.vue'
import SidePanelLayout from '@/components/layout/SidePanelLayout.vue'
import SemanticIndexSessionModal from '@/components/analysis/SemanticIndexSessionModal.vue'
import OwnerPromptModal from '@/components/analysis/member/OwnerPromptModal.vue'
import IncrementalImportModal from '@/components/analysis/IncrementalImportModal.vue'
const MessageExportModal = defineAsyncComponent(() => import('@/components/MessageExport/MessageExportModal.vue'))
import ActionToolsPanel from '@/components/layout/ActionToolsPanel.vue'
import { LoadingDots, LoadingState } from '@/components/UI'
import { useSessionStore } from '@/stores/session'
import { useLayoutStore } from '@/stores/layout'
import { useSettingsStore } from '@/stores/settings'
import { useSessionAnalysisPageBase } from '@/composables'
import { useInsightTabAnalytics } from '@/composables/useInsightTabAnalytics'
import { IS_WEB_WASM } from '@/utils/platform'

const { t } = useI18n()

const route = useRoute()
const router = useRouter()
const sessionStore = useSessionStore()
const layoutStore = useLayoutStore()
const settingsStore = useSettingsStore()
const { currentSessionId } = storeToRefs(sessionStore)

const showSemanticIndexModal = ref(false)

// "我是谁"提示弹窗状态
const showOwnerPromptModal = ref(false)

// 增量导入弹窗状态
const showIncrementalImportModal = ref(false)

// 导出聊天记录弹窗状态
const showMessageExportModal = ref(false)

// 成员管理弹窗状态
const showMemberManagementModal = ref(false)

// 打开聊天记录查看器
function openChatRecordViewer() {
  layoutStore.openChatRecords({})
}

// Tab 配置 - 私聊包含洞察、AI 对话、记忆和更多工具
const tabs = [
  { id: 'insights', labelKey: 'analysis.tabs.insights', icon: 'i-heroicons-presentation-chart-bar' },
  { id: 'ai-chat', labelKey: 'analysis.tabs.aiChat', icon: 'i-heroicons-chat-bubble-left-ellipsis' },
  { id: 'memory', labelKey: 'analysis.tabs.memory', icon: 'i-heroicons-light-bulb' },
  { id: 'more', labelKey: 'analysis.tabs.more', icon: 'i-heroicons-squares-2x2' },
]

const {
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
  initialTimeState,
  invalidateAnalysisData,
  refreshAfterImport,
  timeSelectVersion,
  handleTimeRangeInitialized,
} = useSessionAnalysisPageBase({
  route,
  router,
  currentSessionId,
  selectSession: sessionStore.selectSession,
  defaultTab:
    IS_WEB_WASM && settingsStore.defaultSessionTab === 'memory' ? 'insights' : settingsStore.defaultSessionTab,
  validTabIds: tabs.map((tab) => tab.id),
})

provide('session-switch-loading', isSessionSwitching)

const trackInsightTab = useInsightTabAnalytics({
  chatType: 'private',
  isActive: () => activeTab.value === 'insights' && !isSessionSwitching.value,
  sessionId: currentSessionId,
  routePath: () => route.path,
})

// 当前筛选后的消息总数
const filteredMessageCount = computed(() => {
  return memberActivity.value.reduce((sum, m) => sum + m.messageCount, 0)
})

// 当前筛选后的活跃成员数
const filteredMemberCount = computed(() => {
  return memberActivity.value.filter((m) => m.messageCount > 0).length
})

// 获取对方头像
const otherMemberAvatar = computed(() => {
  if (!session.value) return null
  if (session.value.memberAvatar) return session.value.memberAvatar
  if (memberActivity.value.length === 0) return null

  // 1. 优先尝试排除 ownerId
  if (session.value.ownerId) {
    const other = memberActivity.value.find((m) => m.platformId !== session.value?.ownerId)
    if (other?.avatar) return other.avatar
  }

  // 2. 尝试匹配会话名称 (通常私聊名称就是对方昵称)
  const sameName = memberActivity.value.find((m) => m.name === session.value?.name)
  if (sameName?.avatar) return sameName.avatar

  // 3. 如果只有两个成员，取另一个
  if (memberActivity.value.length === 2) {
    // 这里很难判断谁是"另一个"，因为不知道谁是"我"
    // 但通常 memberActivity 是按消息数排序的，或者按 ID 排序
    // 暂时不盲目取
  }

  return null
})
</script>

<template>
  <div class="relative flex h-full flex-col dark:bg-page-dark" style="padding-top: var(--titlebar-area-height)">
    <div
      v-if="isSessionSwitching"
      data-testid="private-chat-switch-loading"
      class="absolute inset-0 z-20 flex cursor-wait items-center justify-center bg-page-bg dark:bg-page-dark"
      :style="{ paddingTop: 'var(--titlebar-area-height)' }"
      role="status"
      aria-live="polite"
      :aria-label="t('common.loading')"
    >
      <LoadingDots />
    </div>

    <!-- Content -->
    <template v-if="session">
      <SessionAnalysisHeader
        :key="timeSelectVersion"
        v-model:active-tab="activeTab"
        v-model:time-range-value="timeRangeValue"
        :title="session.name"
        :avatar="otherMemberAvatar"
        icon="i-heroicons-user"
        icon-class="bg-pink-600 text-white dark:bg-pink-500 dark:text-white"
        :tabs="tabs"
        :current-session-id="currentSessionId"
        :initial-time-state="timeRangeValue?.state ?? initialTimeState"
        @open-incremental-import="showIncrementalImportModal = true"
        @open-member-management="showMemberManagementModal = true"
        @update:full-range="fullTimeRange = $event"
        @time-range-initialized="handleTimeRangeInitialized"
      />

      <SidePanelLayout
        :session-id="currentSessionId"
        :default-view="activeTab === 'memory' && !IS_WEB_WASM ? 'topics' : 'records'"
      >
        <!-- Tab Content -->
        <div class="relative flex-1 overflow-y-auto">
          <!-- Loading Overlay -->
          <LoadingState v-if="isLoading && !isSessionSwitching" variant="overlay" :text="t('common.loading')" />

          <div class="h-full">
            <Transition name="tab-slide" mode="out-in">
              <PrivateChatInsights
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
                :time-filter="timeFilter"
                @select-tab="trackInsightTab"
              />
              <ChatExplorer
                v-else-if="activeTab === 'ai-chat'"
                :key="'ai-chat-' + currentSessionId"
                :session-id="currentSessionId!"
                :session-name="session.name"
                chat-type="private"
                :time-filter="timeFilter"
              />
              <MemoryTab
                v-else-if="activeTab === 'memory'"
                :key="'memory-' + currentSessionId"
                :session-id="currentSessionId!"
                :session-name="session.name"
              />
              <MoreTab
                v-else-if="activeTab === 'more'"
                :key="'more-' + currentSessionId"
                :session-id="currentSessionId!"
                chat-type="private"
              />
            </Transition>
          </div>
        </div>
      </SidePanelLayout>

      <ActionToolsPanel
        @open-incremental-import="showIncrementalImportModal = true"
        @open-semantic-index="showSemanticIndexModal = true"
        @open-member-management="showMemberManagementModal = true"
        @open-chat-record="openChatRecordViewer"
        @open-message-export="showMessageExportModal = true"
      />
    </template>

    <!-- Empty State -->
    <div v-else-if="!isInitialLoad" class="flex h-full items-center justify-center">
      <p class="text-gray-500">{{ t('analysis.privateChat.loadError') }}</p>
    </div>

    <!-- 语义索引弹窗（当前对话） -->
    <SemanticIndexSessionModal
      v-if="currentSessionId && session"
      v-model="showSemanticIndexModal"
      :session-id="currentSessionId"
      :message-count="session.messageCount"
    />

    <!-- "我是谁"提示弹窗（内部自动检测并弹出） -->
    <OwnerPromptModal
      v-if="currentSessionId && session"
      v-model="showOwnerPromptModal"
      :session-id="currentSessionId"
      chat-type="private"
      auto-check
    />

    <!-- 增量导入弹窗 -->
    <IncrementalImportModal
      v-if="currentSessionId && session"
      v-model="showIncrementalImportModal"
      :session-id="currentSessionId"
      :session-name="session.name"
      @imported="
        () => {
          refreshAfterImport()
          sessionStore.loadSessions()
        }
      "
    />

    <!-- 导出聊天记录弹窗 -->
    <MessageExportModal v-if="currentSessionId" v-model="showMessageExportModal" />

    <!-- 成员管理弹窗 -->
    <UModal v-if="currentSessionId" v-model:open="showMemberManagementModal" :ui="{ content: 'max-w-6xl h-[85vh]' }">
      <template #content>
        <div class="flex h-full flex-col overflow-hidden bg-white dark:bg-page-dark">
          <div
            class="flex flex-none items-center justify-between border-b border-gray-200 px-5 py-3 dark:border-gray-700"
          >
            <div>
              <h2 class="text-lg font-semibold text-gray-900 dark:text-white">
                {{ t('analysis.tooltip.memberManagement') }}
              </h2>
              <p class="text-sm text-gray-500 dark:text-gray-400">
                {{ t('members.private.description', { count: session?.memberCount ?? 0 }) }}
              </p>
            </div>
            <UButton variant="ghost" icon="i-heroicons-x-mark" size="sm" @click="showMemberManagementModal = false" />
          </div>
          <div class="flex-1 overflow-hidden">
            <MemberList
              :session-id="currentSessionId"
              :show-header="false"
              chat-type="private"
              @view-records="showMemberManagementModal = false"
              @data-changed="invalidateAnalysisData"
            />
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<style scoped>
.tab-slide-enter-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.tab-slide-enter-from {
  opacity: 0;
  transform: translateY(10px);
}
</style>
