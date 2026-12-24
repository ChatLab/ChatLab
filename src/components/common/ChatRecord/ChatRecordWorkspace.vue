<script setup lang="ts">
/**
 * Shared chat record workspace.
 *
 * The drawer and Memory > Records reuse the continuous message stream,
 * summary timeline, and bidirectional scroll synchronization.
 */
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useToast } from '@/composables/useToast'
import { useSessionIndexService, type ChatSessionItem } from '@/services'
import { useSessionStore } from '@/stores/session'
import { getRouteSessionId } from '@/routes/session'
import FilterPanel from './FilterPanel.vue'
import MessageList from './MessageList.vue'
import SessionTimeline from './SessionTimeline.vue'
import ChatTopicsPanel from './ChatTopicsPanel.vue'
import type { ChatTopicHighlight } from './topic-highlight'
import dayjs from 'dayjs'
import type { ChatRecordQuery } from './types'
import { preserveChatRecordSessionId, resolveChatRecordSessionId, scopeChatRecordQueryToSession } from './query-session'
import {
  resolveChatRecordIndexAction,
  useQueryVersion,
  type ChatRecordIndexAction,
  type ChatRecordIndexState,
} from './workspace-state'

const props = withDefaults(
  defineProps<{
    sessionId?: string | null
    initialQuery?: ChatRecordQuery | null
    active?: boolean
    mode?: 'drawer' | 'page'
    showTopics?: boolean
  }>(),
  {
    initialQuery: null,
    active: true,
    mode: 'drawer',
    showTopics: false,
  }
)

const { t } = useI18n()
const toast = useToast()
const route = useRoute()
const sessionStore = useSessionStore()

const localQuery = ref<ChatRecordQuery>({})
const timelineCollapsed = ref(false)
const activeSessionId = ref<number | undefined>()
const sessionsCache = ref<ChatSessionItem[]>([])
const messageTimestamps = shallowRef<number[]>([])
const indexState = ref<ChatRecordIndexState>('loading')
const isGeneratingIndex = ref(false)
const timelineVersion = ref(0)
const visibleDayKey = ref<string | null>(null)
const highlightedTopic = ref<ChatTopicHighlight | null>(null)
const initialization = useQueryVersion()

const isPageMode = computed(() => props.mode === 'page')
const indexAction = computed<ChatRecordIndexAction>(() =>
  isPageMode.value ? resolveChatRecordIndexAction(indexState.value) : null
)
const fallbackSessionId = computed(() => props.sessionId?.trim() || getRouteSessionId(route))
const initialSessionId = computed(() => resolveChatRecordSessionId(props.initialQuery ?? {}, fallbackSessionId.value))
const effectiveSessionId = computed(() =>
  props.active ? resolveChatRecordSessionId(localQuery.value, fallbackSessionId.value) : null
)

const dataVersion = computed(() => sessionStore.getSessionDataVersion(effectiveSessionId.value))

watch([effectiveSessionId, dataVersion], ([id, version], [previousId, previousVersion]) => {
  if (!id || id !== previousId || version <= previousVersion) return
  timelineVersion.value++
  void loadIndex()
})

function resetWorkspace() {
  localQuery.value = {}
  activeSessionId.value = undefined
  sessionsCache.value = []
  messageTimestamps.value = []
  visibleDayKey.value = null
  highlightedTopic.value = null
}

function initializeWorkspace() {
  resetWorkspace()
  if (props.active) {
    const initialQuery = props.initialQuery ? { ...toRaw(props.initialQuery) } : {}
    const sessionId = initialSessionId.value
    localQuery.value = sessionId ? scopeChatRecordQueryToSession(initialQuery, sessionId) : initialQuery
  }
  return loadIndex()
}

// Retrying or generating the index must preserve any filters applied in the meantime.
async function loadIndex() {
  const version = initialization.begin()
  isGeneratingIndex.value = false
  indexState.value = 'loading'
  if (!props.active) return
  const requestedSessionId = effectiveSessionId.value
  if (!requestedSessionId) {
    indexState.value = 'missing'
    return
  }

  try {
    const service = useSessionIndexService()
    const [stats, sessions] = await Promise.all([
      service.getStats(requestedSessionId),
      service.getSessions(requestedSessionId),
    ])
    if (!initialization.isCurrent(version)) return

    sessionsCache.value = sessions
    indexState.value = stats.hasIndex || sessions.length > 0 ? 'ready' : 'missing'
    activeSessionId.value ??= sessions[sessions.length - 1]?.id
  } catch (error) {
    if (!initialization.isCurrent(version)) return
    console.error('Failed to load chat record sessions:', error)
    indexState.value = 'error'
  }
}

function handleApplyFilter(query: ChatRecordQuery) {
  localQuery.value = preserveChatRecordSessionId(query, localQuery.value)
}

function handleResetFilter() {
  localQuery.value = preserveChatRecordSessionId({}, localQuery.value)
}

function handleMessageTimestampsChange(timestamps: number[]) {
  messageTimestamps.value = timestamps
  if (!visibleDayKey.value && timestamps.length > 0) {
    visibleDayKey.value = dayjs.unix(timestamps[timestamps.length - 1]!).format('YYYY-MM-DD')
  }
}

// Messages and the timeline load independently; either can arrive first.
const matchedSessionIds = computed(() => {
  if (!localQuery.value.keywords?.length || !sessionsCache.value.length) return undefined
  const sessionIds = new Set<number>()
  for (const ts of messageTimestamps.value) {
    const session = sessionsCache.value.find((item) => ts >= item.startTs && ts <= item.endTs)
    if (session) sessionIds.add(session.id)
  }
  return sessionIds.size > 0 ? sessionIds : undefined
})

function handleVisibleMessageChange(payload: { id: number; timestamp: number }) {
  visibleDayKey.value = dayjs.unix(payload.timestamp).format('YYYY-MM-DD')
  if (!sessionsCache.value.length) return

  let targetSession = sessionsCache.value.find(
    (session) => payload.timestamp >= session.startTs && payload.timestamp <= session.endTs
  )

  if (!targetSession) {
    for (const session of sessionsCache.value) {
      if (session.firstMessageId <= payload.id) targetSession = session
      else break
    }
  }

  if (targetSession && targetSession.id !== activeSessionId.value) {
    activeSessionId.value = targetSession.id
  }
}

function handleSessionSelect(segmentId: number, firstMessageId: number) {
  activeSessionId.value = segmentId
  localQuery.value = { ...localQuery.value, scrollToMessageId: firstMessageId }
}

function handleJumpToMessage(messageId: number) {
  localQuery.value = preserveChatRecordSessionId({ scrollToMessageId: messageId }, localQuery.value)
}

function handleHighlightTopic(topic: ChatTopicHighlight | null) {
  highlightedTopic.value = topic
    ? {
        ...topic,
        messageIds: [...topic.messageIds],
        timeRanges: topic.timeRanges.map((range) => ({ ...range })),
      }
    : null
}

function handleSummaryUpdated(updatedSession: ChatSessionItem) {
  const index = sessionsCache.value.findIndex((session) => session.id === updatedSession.id)
  if (index !== -1) sessionsCache.value[index] = updatedSession
}

function handleSessionsUpdated(sessions: ChatSessionItem[]) {
  sessionsCache.value = sessions
  // Only a successful index read can enable generation.
  if (sessions.length > 0) indexState.value = 'ready'
}

async function generateIndex() {
  const sessionId = effectiveSessionId.value
  if (!sessionId || isGeneratingIndex.value || indexAction.value !== 'generate') return

  const version = initialization.current
  isGeneratingIndex.value = true
  try {
    const count = await useSessionIndexService().generate(sessionId)
    if (!initialization.isCurrent(version)) return
    toast.success(t('records.workspace.indexGenerated', { count }))
    timelineVersion.value++
    await loadIndex()
  } catch (error) {
    if (!initialization.isCurrent(version)) return
    toast.fail(t('records.workspace.indexGenerationFailed'), { description: String(error) })
  } finally {
    if (initialization.isCurrent(version)) isGeneratingIndex.value = false
  }
}

watch([() => props.active, initialSessionId, () => props.initialQuery], () => initializeWorkspace(), {
  immediate: true,
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div
      class="flex min-h-0 flex-1 flex-col overflow-hidden bg-white dark:bg-page-dark"
      data-testid="chat-record-workspace"
    >
      <FilterPanel
        :query="localQuery"
        :session-id="effectiveSessionId || undefined"
        @apply="handleApplyFilter"
        @reset="handleResetFilter"
      />

      <div
        v-if="indexAction === 'generate'"
        class="flex shrink-0 items-start justify-between gap-4 border-b border-amber-200/70 bg-amber-50/80 px-4 py-3 dark:border-amber-800/50 dark:bg-amber-950/20"
      >
        <div class="flex min-w-0 gap-3">
          <UIcon name="i-heroicons-queue-list" class="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div class="min-w-0">
            <p class="text-sm font-medium text-amber-900 dark:text-amber-100">
              {{ t('records.workspace.indexMissingTitle') }}
            </p>
            <p class="mt-0.5 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
              {{ t('records.workspace.indexMissingDescription') }}
            </p>
          </div>
        </div>
        <UButton
          class="shrink-0"
          color="warning"
          variant="soft"
          size="sm"
          icon="i-heroicons-bolt"
          :loading="isGeneratingIndex"
          @click="generateIndex"
        >
          {{ t('records.workspace.generateIndex') }}
        </UButton>
      </div>

      <div
        v-else-if="indexAction === 'retry'"
        class="flex shrink-0 items-start justify-between gap-4 border-b border-red-200/70 bg-red-50/80 px-4 py-3 dark:border-red-800/50 dark:bg-red-950/20"
      >
        <div class="flex min-w-0 gap-3">
          <UIcon name="i-heroicons-exclamation-circle" class="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
          <div class="min-w-0">
            <p class="text-sm font-medium text-red-900 dark:text-red-100">
              {{ t('records.workspace.indexLoadFailedTitle') }}
            </p>
            <p class="mt-0.5 text-xs leading-relaxed text-red-700 dark:text-red-300">
              {{ t('records.workspace.indexLoadFailedDescription') }}
            </p>
          </div>
        </div>
        <UButton
          class="shrink-0"
          color="error"
          variant="soft"
          size="sm"
          icon="i-heroicons-arrow-path"
          @click="loadIndex"
        >
          {{ t('common.retry') }}
        </UButton>
      </div>

      <div class="flex min-h-0 flex-1">
        <SessionTimeline
          v-if="effectiveSessionId"
          :key="`${effectiveSessionId}-${timelineVersion}`"
          v-model:collapsed="timelineCollapsed"
          :session-id="effectiveSessionId"
          :active-session-id="activeSessionId"
          :filter-start-ts="localQuery.startTs"
          :filter-end-ts="localQuery.endTs"
          :filter-matched-session-ids="matchedSessionIds"
          @select="handleSessionSelect"
          @summary-updated="handleSummaryUpdated"
          @sessions-updated="handleSessionsUpdated"
        />

        <div class="min-h-0 min-w-0 flex-1">
          <MessageList
            v-if="active"
            :query="localQuery"
            :data-version="dataVersion"
            :highlight-topic="highlightedTopic"
            @visible-message-change="handleVisibleMessageChange"
            @jump-to-message="handleJumpToMessage"
            @message-timestamps-change="handleMessageTimestampsChange"
          />
        </div>

        <Teleport v-if="showTopics && effectiveSessionId" defer to="#side-panel-topics">
          <ChatTopicsPanel
            :session-id="effectiveSessionId"
            :day-key="visibleDayKey"
            @jump-to-message="handleJumpToMessage"
            @highlight-topic="handleHighlightTopic"
          />
        </Teleport>
      </div>
    </div>
  </div>
</template>

<style scoped>
[data-testid='chat-record-workspace'] :deep(.chat-record-message-content),
[data-testid='chat-record-workspace'] :deep(.chat-record-message-content *) {
  -webkit-user-select: text;
  user-select: text;
}
</style>
