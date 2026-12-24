/**
 * AI 对话 Composable
 * 现在仅负责把指定会话绑定到全局运行时 Store，避免页面切换时丢失进行中的任务。
 */

import { computed, toRef, toValue, watch, type MaybeRefOrGetter } from 'vue'
import { useAIChatStore } from '@/stores/aiChat'
import type {
  ChatMessage,
  ToolStatus,
  ToolCallRecord,
  ToolBlockContent,
  MentionedMemberContext,
  ContentBlock,
  SendMessageOptions,
  SendMessageResult,
} from '@/stores/aiChat'
import type { TokenUsage, AgentRuntimeStatus } from '@openchatlab/shared-types'

// TokenUsage & AgentRuntimeStatus — re-export from shared/types
export type { TokenUsage, AgentRuntimeStatus }
export type {
  ChatMessage,
  ToolStatus,
  ToolCallRecord,
  ToolBlockContent,
  MentionedMemberContext,
  ContentBlock,
  SendMessageOptions,
  SendMessageResult,
}

export function useAIChat(
  sessionId: string,
  sessionName: string,
  timeFilter?: { startTs: number; endTs: number },
  chatType: 'group' | 'private' = 'group',
  locale: MaybeRefOrGetter<string> = 'zh-CN',
  initialAIChatId?: string | null
) {
  const aiChatStore = useAIChatStore()
  const params = { sessionId, sessionName, timeFilter, chatType }
  const { chatKey, state } = aiChatStore.ensureSessionState({ ...params, locale: toValue(locale) })
  watch(
    () => toValue(locale),
    (next) => aiChatStore.ensureSessionState({ ...params, locale: next })
  )

  const initialization = aiChatStore.resetToSelectorOnEnter(chatKey, initialAIChatId)

  return {
    initialization,
    inputDraft: toRef(state, 'inputDraft'),
    messages: toRef(state, 'messages'),
    isAIThinking: computed(() => aiChatStore.isDisplayedChatGenerating(chatKey)),
    scopeBusy: computed(() => aiChatStore.isScopeBusy(chatKey)),
    editNotice: toRef(state, 'editNotice'),
    currentAIChatId: toRef(state, 'currentAIChatId'),
    currentToolStatus: toRef(state, 'currentToolStatus'),
    toolsUsedInCurrentRound: toRef(state, 'toolsUsedInCurrentRound'),
    sessionTokenUsage: toRef(state, 'sessionTokenUsage'),
    agentStatus: toRef(state, 'agentStatus'),
    selectedAssistantId: toRef(state, 'selectedAssistantId'),
    sendMessage: (content: string, options?: SendMessageOptions) => aiChatStore.sendMessage(chatKey, content, options),
    editMessageAndRegenerate: (messageId: string, content: string, options?: SendMessageOptions) =>
      aiChatStore.editMessageAndRegenerate(chatKey, messageId, content, options),
    loadAIChat: (aiChatId: string) => aiChatStore.loadAIChat(chatKey, aiChatId),
    startNewAIChat: (assistantId?: string) => aiChatStore.startNewAIChat(chatKey, { assistantId }),
    stopGeneration: () => aiChatStore.stopGeneration(chatKey),
  }
}
