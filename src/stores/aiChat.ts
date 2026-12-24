/**
 * AI 对话运行时 Store
 * 将流式对话状态提升到全局，并为每个 conversation 单独维护消息缓冲，
 * 这样页面切换或切换其他对话时，后台推理仍能持续写回正确的会话。
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import { storeToRefs } from 'pinia'
import { usePromptStore } from '@/stores/prompt'
import { useSessionStore } from '@/stores/session'
import { useSettingsStore } from '@/stores/settings'
import { useDataService, useAIService, useLLMService } from '@/services'
import type { AIMessage as PersistedAIMessage } from '@/services/ai/types'
import { createChatDraft, type ChatDraft } from './aiChatDraft'
import { useLLMStore } from '@/stores/llm'
import type { TokenUsage, AgentRuntimeStatus, SerializedErrorInfo } from '@openchatlab/shared-types'
import { useAgentStreamService } from '@/services/ai-stream/service'
import { buildSerializablePreprocessConfig, shouldEnsureDesensitizeRulesBeforeSerialize } from './aiPreprocessConfig'
import type { ChartPayload, ChatEvidencePayload } from '@openchatlab/core'
import {
  getDefaultGeneralAssistantId,
  type AIEntityRef,
  type CrossChatEvidencePayload,
} from '@openchatlab/shared-types'
import type { PlanContentBlock, PlanDraftContentBlock } from '@/services/ai/planBlocks'
import { getPersistedProcessDurationMs, toSerializableContentBlocks } from './aiChatContentBlocks'
import type { ToolStatus } from './aiToolLifecycle'
import type { AgentStreamParams, AgentStreamResult } from '@/services/ai-stream/types'
import { createTurnStream, setAgentPhase, normalizeSerializedError } from './aiChatStream'
import { reportError } from '@/services/log-report'

export type { ToolStatus } from './aiToolLifecycle'

// 工具调用记录
export interface ToolCallRecord {
  name: string
  displayName: string
  status: 'running' | 'done' | 'error'
  timestamp: number
  /** 工具调用参数（如搜索关键词等） */
  params?: Record<string, unknown>
}

export interface ToolBlockContent {
  name: string
  displayName: string
  status: 'running' | 'done' | 'error'
  params?: Record<string, unknown>
  durationMs?: number
  /** Runtime-only tool row used while a render-only tool is still generating its visible block. */
  transient?: boolean
  /** Provider-issued tool call id; replayed verbatim so multi-turn requests stay cache-stable */
  toolCallId?: string
  /** Truncated tool result text persisted for history replay */
  result?: string
  /** Full safe text result shown to the user; history replay continues to use result. */
  displayResult?: string
  /** Whether the tool execution failed (from the agent runtime, not UI render errors) */
  isError?: boolean
}

export interface MentionedMemberContext {
  memberId: number
  platformId: string
  displayName: string
  aliases: string[]
  mentionText: string
}

// 内容块类型（用于 AI 消息的流式混合渲染）
export type ContentBlock =
  | { type: 'text'; text: string; processDurationMs?: number }
  | { type: 'think'; tag: string; text: string; durationMs?: number }
  | { type: 'chart'; chart: ChartPayload }
  | { type: 'evidence'; evidence: ChatEvidencePayload }
  | { type: 'cross_chat_evidence'; evidence: CrossChatEvidencePayload }
  | PlanContentBlock
  | PlanDraftContentBlock
  | {
      type: 'tool'
      tool: ToolBlockContent
    }
  | { type: 'skill'; skillId: string; skillName: string }
  | { type: 'error'; error: SerializedErrorInfo }
  | {
      type: 'summary_meta'
      bufferBoundaryTimestamp: number
      compressedMessageCount: number
    }

// 消息类型
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'summary'
  content: string
  timestamp: number
  parentId?: string | null
  dataSource?: {
    toolsUsed: string[]
    toolRounds: number
  }
  /** @deprecated 使用 contentBlocks 替代 */
  toolCalls?: ToolCallRecord[]
  /** AI 消息的内容块数组（按时序排列的文本和工具调用） */
  contentBlocks?: ContentBlock[]
  isStreaming?: boolean
  /** Runtime wall-clock duration from request start until the final response begins. */
  processDurationMs?: number
  entityRefs?: AIEntityRef[]
}

interface OwnerInfo {
  platformId: string
  displayName: string
}

export interface AIChatBuffer {
  inputDraft: ChatDraft
  messages: ChatMessage[]
  assistantId: string | null
  loaded: boolean
  sessionTokenUsage: TokenUsage
  currentToolStatus: ToolStatus | null
  toolsUsedInCurrentRound: string[]
  agentStatus: AgentRuntimeStatus | null
  editNotice: 'saveUnknown' | 'usagePending' | 'failed' | null
}

export interface AIChatSessionState {
  kind: 'session' | 'global'
  sessionId: string
  sessionName: string
  chatType: 'group' | 'private'
  locale: string
  timeFilter?: { startTs: number; endTs: number }
  readonly selectedAssistantId: string | null
  readonly inputDraft: ChatDraft
  readonly messages: ChatMessage[]
  readonly editNotice: AIChatBuffer['editNotice']
  currentAIChatId: string | null
  readonly currentToolStatus: ToolStatus | null
  readonly toolsUsedInCurrentRound: string[]
  readonly sessionTokenUsage: TokenUsage
  readonly agentStatus: AgentRuntimeStatus | null
  ownerInfo?: OwnerInfo
  aiChatBuffers: Record<string, AIChatBuffer>
}

export interface AIBackgroundTask {
  requestId: string
  agentRequestId?: string
  aborted?: boolean
  kind: 'session' | 'global'
  chatKey: string
  sessionId: string
  sessionName: string
  chatType: 'group' | 'private'
  aiChatId: string | null
  questionPreview: string
  startedAt: number
}

export interface EnsureAIChatSessionParams {
  kind?: 'session' | 'global'
  sessionId: string
  sessionName: string
  chatType: 'group' | 'private'
  locale: string
  timeFilter?: { startTs: number; endTs: number }
}

export interface SendMessageResult {
  success: boolean
  reason?: 'busy' | 'empty' | 'no_config' | 'error' | 'aborted'
  activeTask?: AIBackgroundTask | null
}

export interface SendMessageOptions {
  skill?: { id: string; name: string }
  mentionedMembers?: MentionedMemberContext[]
  entityRefs?: AIEntityRef[]
  /** Called once the user message has passed preflight checks and entered the visible conversation. */
  onAccepted?: () => void
}

const DRAFT_AI_CHAT_KEY = '__draft__'

function buildTimeFilterKey(timeFilter?: { startTs: number; endTs: number }): string {
  if (!timeFilter) return 'all'
  return `${timeFilter.startTs}_${timeFilter.endTs}`
}

export function buildAIChatKey(params: {
  kind?: 'session' | 'global'
  sessionId: string
  chatType: 'group' | 'private'
  timeFilter?: { startTs: number; endTs: number }
}): string {
  if (params.kind === 'global') return 'global'
  return `${params.sessionId}:${params.chatType}:${buildTimeFilterKey(params.timeFilter)}`
}

function createEmptyTokenUsage(): TokenUsage {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

function toTokenUsage(data: { [K in keyof TokenUsage]?: number }): TokenUsage {
  return {
    promptTokens: data.promptTokens ?? 0,
    completionTokens: data.completionTokens ?? 0,
    totalTokens: data.totalTokens ?? 0,
    cacheReadTokens: data.cacheReadTokens ?? 0,
    cacheWriteTokens: data.cacheWriteTokens ?? 0,
  }
}

function toRuntimeMessage(msg: PersistedAIMessage): ChatMessage {
  const contentBlocks = msg.contentBlocks as ContentBlock[] | undefined
  return {
    id: msg.id,
    role: msg.role,
    content: msg.content,
    timestamp: msg.timestamp * 1000,
    parentId: msg.parentId,
    contentBlocks,
    processDurationMs: getPersistedProcessDurationMs(contentBlocks),
    entityRefs: msg.entityRefs,
  }
}

function createAIChatBuffer(assistantId: string | null = null): AIChatBuffer {
  return {
    inputDraft: createChatDraft(),
    messages: [],
    assistantId,
    loaded: false,
    sessionTokenUsage: createEmptyTokenUsage(),
    currentToolStatus: null,
    toolsUsedInCurrentRound: [],
    agentStatus: null,
    editNotice: null,
  }
}

function createSessionState(params: EnsureAIChatSessionParams): AIChatSessionState {
  const draftBuffer = createAIChatBuffer(getDefaultGeneralAssistantId(params.locale))
  return {
    kind: params.kind ?? 'session',
    sessionId: params.sessionId,
    sessionName: params.sessionName,
    chatType: params.chatType,
    locale: params.locale,
    timeFilter: params.timeFilter,
    currentAIChatId: null,
    get selectedAssistantId() {
      return displayedBuffer(this).assistantId
    },
    get inputDraft() {
      return displayedBuffer(this).inputDraft
    },
    get messages() {
      return displayedBuffer(this).messages
    },
    get sessionTokenUsage() {
      return displayedBuffer(this).sessionTokenUsage
    },
    get currentToolStatus() {
      return displayedBuffer(this).currentToolStatus
    },
    get toolsUsedInCurrentRound() {
      return displayedBuffer(this).toolsUsedInCurrentRound
    },
    get agentStatus() {
      return displayedBuffer(this).agentStatus
    },
    get editNotice() {
      return displayedBuffer(this).editNotice
    },
    ownerInfo: undefined,
    aiChatBuffers: {
      [DRAFT_AI_CHAT_KEY]: draftBuffer,
    },
  }
}

function getDisplayedBufferKey(state: AIChatSessionState): string {
  return state.currentAIChatId ?? DRAFT_AI_CHAT_KEY
}

function displayedBuffer(state: AIChatSessionState): AIChatBuffer {
  return state.aiChatBuffers[getDisplayedBufferKey(state)]
}

export const useAIChatStore = defineStore('aiChatRuntime', () => {
  const sessionStates = ref<Record<string, AIChatSessionState>>({})
  const activeTask = ref<AIBackgroundTask | null>(null)

  const promptStore = usePromptStore()
  const sessionStore = useSessionStore()
  const settingsStore = useSettingsStore()
  const llmStore = useLLMStore()
  const { aiGlobalSettings } = storeToRefs(promptStore)

  let pendingFocusReturnChatKey: string | null = null
  const aiChatSelectionGenerations = new Map<string, number>()

  function advanceAIChatSelection(chatKey: string): number {
    const generation = (aiChatSelectionGenerations.get(chatKey) ?? 0) + 1
    aiChatSelectionGenerations.set(chatKey, generation)
    return generation
  }

  function isLatestAIChatSelection(chatKey: string, generation: number): boolean {
    return aiChatSelectionGenerations.get(chatKey) === generation
  }

  function generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  }

  function ensureSessionState(params: EnsureAIChatSessionParams): { chatKey: string; state: AIChatSessionState } {
    const chatKey = buildAIChatKey(params)
    const existing = sessionStates.value[chatKey]

    if (existing) {
      existing.sessionName = params.sessionName
      existing.chatType = params.chatType
      const draft = existing.aiChatBuffers[DRAFT_AI_CHAT_KEY]
      if (existing.locale !== params.locale && draft?.assistantId === getDefaultGeneralAssistantId(existing.locale)) {
        draft.assistantId = getDefaultGeneralAssistantId(params.locale)
      }
      existing.locale = params.locale
      existing.timeFilter = params.timeFilter
      return { chatKey, state: existing }
    }

    const state = createSessionState(params)
    sessionStates.value[chatKey] = state
    // 新建会话状态后，必须返回 store 中的响应式代理对象；
    // 否则首屏会绑定到原始对象，点击后要切页回来才会看到更新。
    const reactiveState = sessionStates.value[chatKey]
    return { chatKey, state: reactiveState }
  }

  function ensureGlobalState(locale: string): { chatKey: string; state: AIChatSessionState } {
    return ensureSessionState({
      kind: 'global',
      sessionId: '',
      sessionName: 'Global AI analysis',
      chatType: 'group',
      locale,
    })
  }

  function getSessionState(chatKey: string): AIChatSessionState | null {
    return sessionStates.value[chatKey] ?? null
  }

  function getActiveTaskState(): AIChatSessionState | null {
    if (!activeTask.value) return null
    return getSessionState(activeTask.value.chatKey)
  }

  function getOrCreateBuffer(
    state: AIChatSessionState,
    bufferKey: string,
    assistantId: string | null = null
  ): AIChatBuffer {
    if (!state.aiChatBuffers[bufferKey]) {
      state.aiChatBuffers[bufferKey] = createAIChatBuffer(assistantId)
    }
    return state.aiChatBuffers[bufferKey]
  }

  function isScopeBusy(chatKey: string) {
    return activeTask.value?.chatKey === chatKey && !activeTask.value.aborted
  }

  function isDisplayedChatGenerating(chatKey: string) {
    const state = getSessionState(chatKey)
    const task = activeTask.value
    return task?.chatKey === chatKey && !task.aborted && task.aiChatId === state?.currentAIChatId
  }

  function bindDisplayedBuffer(state: AIChatSessionState, bufferKey: string): void {
    state.currentAIChatId = bufferKey === DRAFT_AI_CHAT_KEY ? null : bufferKey
  }

  async function getOwnerInfo(state: AIChatSessionState): Promise<OwnerInfo | undefined> {
    const ownerId = sessionStore.getSessionById(state.sessionId)?.ownerId
    if (!ownerId) {
      state.ownerInfo = undefined
      return
    }
    if (state.ownerInfo?.platformId === ownerId) return state.ownerInfo

    try {
      const members = await useDataService().getMembers(state.sessionId)
      const owner = members.find((member) => member.platformId === ownerId)
      state.ownerInfo = {
        platformId: ownerId,
        displayName: owner?.groupNickname || owner?.accountName || ownerId,
      }
    } catch (error) {
      console.error('[AI] Failed to load owner information:', error)
      state.ownerInfo = undefined
    }
    return state.ownerInfo
  }

  function startTask(chatKey: string, state: AIChatSessionState, content: string, requestId: string) {
    activeTask.value = {
      requestId,
      kind: state.kind,
      chatKey,
      sessionId: state.sessionId,
      sessionName: state.sessionName,
      chatType: state.chatType,
      aiChatId: state.currentAIChatId,
      questionPreview: content.trim().slice(0, 80),
      startedAt: Date.now(),
    }
    return activeTask.value
  }

  function bindCreatedChat(state: AIChatSessionState, target: AIChatBuffer, requestId: string, id: string) {
    const task = activeTask.value
    if (task?.requestId !== requestId || state.aiChatBuffers[DRAFT_AI_CHAT_KEY] !== target) return false
    const displayed = displayedBuffer(state) === target
    state.aiChatBuffers[id] = target
    if (displayed) state.currentAIChatId = id
    delete state.aiChatBuffers[DRAFT_AI_CHAT_KEY]
    task.aiChatId = id
    return true
  }

  async function loadAIChatForSelection(
    chatKey: string,
    aiChatId: string,
    selectionGeneration: number
  ): Promise<boolean> {
    const state = getSessionState(chatKey)
    if (!state || !isLatestAIChatSelection(chatKey, selectionGeneration)) return false

    try {
      const conversation = await useAIService().getAIChat(aiChatId)
      if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return false

      const belongsToState =
        conversation?.kind === state.kind && (state.kind === 'global' || conversation.sessionId === state.sessionId)
      if (!conversation || !belongsToState) return false

      const buffer = getOrCreateBuffer(state, aiChatId, conversation.assistantId)

      if (!buffer.loaded) {
        const [history, tokenUsage] = await Promise.all([
          useAIService().getMessages(aiChatId),
          useAIService().getAIChatTokenUsage(aiChatId),
        ])
        if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return false

        buffer.messages.splice(0, buffer.messages.length, ...history.map((msg) => toRuntimeMessage(msg)))
        buffer.sessionTokenUsage = toTokenUsage(tokenUsage)
        buffer.loaded = true
        buffer.editNotice = null
      } else if (buffer.editNotice === 'usagePending') {
        const usage = await useAIService()
          .getAIChatTokenUsage(aiChatId)
          .catch(() => null)
        if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return false
        if (usage && buffer.editNotice === 'usagePending') {
          buffer.sessionTokenUsage = toTokenUsage(usage)
          buffer.editNotice = null
        }
      }

      if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return false
      buffer.assistantId = conversation.assistantId
      bindDisplayedBuffer(state, aiChatId)
      return true
    } catch (error) {
      if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return false
      console.error('[AI] 加载对话历史失败：', error)
      return false
    }
  }

  async function loadAIChat(chatKey: string, aiChatId: string): Promise<boolean> {
    if (!getSessionState(chatKey)) return false
    return loadAIChatForSelection(chatKey, aiChatId, advanceAIChatSelection(chatKey))
  }

  function focusAIChat(chatKey: string, aiChatId: string | null): boolean {
    const state = getSessionState(chatKey)
    if (!state) return false

    const bufferKey = aiChatId ?? DRAFT_AI_CHAT_KEY
    if (!state.aiChatBuffers[bufferKey]) {
      return false
    }

    advanceAIChatSelection(chatKey)
    bindDisplayedBuffer(state, bufferKey)
    return true
  }

  function focusActiveTaskAIChat(): boolean {
    if (!activeTask.value || activeTask.value.aborted) return false

    const task = activeTask.value
    const focused = focusAIChat(task.chatKey, task.aiChatId)
    pendingFocusReturnChatKey = focused && task.kind === 'session' ? task.chatKey : null
    return focused
  }

  /**
   * Restore the requested or most recently updated conversation when ChatExplorer mounts.
   * Returning from the floating task bar skips restoration to preserve the running state.
   */
  async function resetToSelectorOnEnter(chatKey: string, preferredAIChatId?: string | null): Promise<void> {
    const shouldPreserveFocusedTask = pendingFocusReturnChatKey === chatKey
    pendingFocusReturnChatKey = null
    if (shouldPreserveFocusedTask) {
      return
    }
    const state = getSessionState(chatKey)
    if (!state || isScopeBusy(chatKey)) return
    const selectionGeneration = advanceAIChatSelection(chatKey)

    if (preferredAIChatId) {
      if (await loadAIChatForSelection(chatKey, preferredAIChatId, selectionGeneration)) return
      if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return
    }

    try {
      const latestAIChat = (await useAIService().getAIChats(state.sessionId))[0]
      if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return
      if (latestAIChat && latestAIChat.id !== preferredAIChatId) {
        if (await loadAIChatForSelection(chatKey, latestAIChat.id, selectionGeneration)) return
        if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return
      }
    } catch (error) {
      if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return
      console.error('[AI] Failed to load the latest conversation:', error)
    }

    if (!isLatestAIChatSelection(chatKey, selectionGeneration)) return
    if (state.currentAIChatId && !focusAIChat(chatKey, null)) startNewAIChat(chatKey)
  }

  function startNewAIChat(
    chatKey: string,
    { assistantId, welcomeMessage }: { assistantId?: string; welcomeMessage?: string } = {}
  ): boolean {
    const state = getSessionState(chatKey)
    if (!state || isScopeBusy(chatKey)) return false

    advanceAIChatSelection(chatKey)
    const defaultId = getDefaultGeneralAssistantId(state.locale)
    const draftBuffer = createAIChatBuffer(
      state.kind === 'global' ? defaultId : (assistantId ?? state.selectedAssistantId ?? defaultId)
    )
    state.aiChatBuffers[DRAFT_AI_CHAT_KEY] = draftBuffer
    bindDisplayedBuffer(state, DRAFT_AI_CHAT_KEY)

    if (welcomeMessage) {
      draftBuffer.messages.push({
        id: generateId('welcome'),
        role: 'assistant',
        content: welcomeMessage,
        timestamp: Date.now(),
      })
    }

    return true
  }

  function sendMessage(chatKey: string, content: string, options?: SendMessageOptions): Promise<SendMessageResult> {
    return generate(chatKey, content, options)
  }

  async function editMessageAndRegenerate(
    chatKey: string,
    messageId: string,
    newContent: string,
    options?: SendMessageOptions
  ): Promise<SendMessageResult> {
    const state = getSessionState(chatKey)
    const content = newContent.trim()
    if (!state?.currentAIChatId) return { success: false, reason: 'error' }
    const messages = state.messages
    const index = messages.findLastIndex((message) => message.role === 'user')
    const original = messages[index]
    const tail = messages.slice(index + 1)
    if (
      !original ||
      original.id !== messageId ||
      original.isStreaming ||
      tail.length > 1 ||
      (tail.length === 1 && tail[0].role !== 'assistant')
    ) {
      return { success: false, reason: 'error' }
    }
    if (original.content.trim() === content) return { success: false, reason: 'empty' }
    return generate(chatKey, content, options, { index, original })
  }

  async function generate(
    chatKey: string,
    content: string,
    options: SendMessageOptions = {},
    edit?: { index: number; original: ChatMessage }
  ): Promise<SendMessageResult> {
    const state = getSessionState(chatKey)
    if (!state || state.editNotice === 'saveUnknown') return { success: false, reason: 'error' }
    if (!content.trim()) return { success: false, reason: 'empty' }
    if (activeTask.value) return { success: false, reason: 'busy', activeTask: activeTask.value }

    const requestId = generateId('req')
    const target = displayedBuffer(state)
    let aiChatId = state.currentAIChatId
    const { kind, sessionId, chatType, locale } = state
    const assistantId = target.assistantId ?? getDefaultGeneralAssistantId(locale)
    const skill = kind === 'session' && options.skill ? { ...options.skill } : undefined
    const members = options.mentionedMembers?.map((member) => ({ ...member, aliases: [...member.aliases] })) ?? []
    const entityRefs = options.entityRefs?.map((ref) => ({ ...ref })) ?? []
    const { enableAutoSkill = true, chartAutoMode = 'suggest', maxMessagesPerRequest } = aiGlobalSettings.value
    const model = llmStore.defaultAssistant
    const params: AgentStreamParams = {
      userMessage: content,
      chatKind: kind,
      sessionId: kind === 'session' ? sessionId : undefined,
      entityRefs: kind === 'global' && entityRefs.length ? entityRefs : undefined,
      historyLeafMessageId: edit ? (edit.original.parentId ?? null) : undefined,
      timeFilter: state.timeFilter ? { ...state.timeFilter } : undefined,
      maxMessagesLimit: maxMessagesPerRequest,
      chatType,
      locale,
      assistantId,
      skillId: skill?.id,
      enableAutoSkill: kind === 'session' && !skill ? enableAutoSkill : undefined,
      chartAutoMode: kind === 'session' && !skill ? (enableAutoSkill ? chartAutoMode : 'explicit') : undefined,
      thinkingLevel:
        model?.configId && model.modelId ? promptStore.getThinkingLevel(model.configId, model.modelId) : undefined,
    }

    advanceAIChatSelection(chatKey)
    const task = startTask(chatKey, state, content, requestId)
    target.currentToolStatus = null
    target.toolsUsedInCurrentRound = []
    target.agentStatus = null
    if (edit || target.editNotice === 'failed') target.editNotice = null
    const ownsTask = () => activeTask.value?.requestId === requestId
    const isCurrent = () => ownsTask() && !task.aborted

    try {
      const hasConfig = await useLLMService().hasConfig()
      if (!isCurrent()) return { success: false, reason: 'aborted' }
      if (!hasConfig) {
        if (edit) target.editNotice = 'failed'
        else
          target.messages.push({
            id: generateId('error'),
            role: 'assistant',
            content: '⚠️ 请先配置 AI 服务。点击左下角「设置」按钮前往「模型配置Tab」进行配置。',
            timestamp: Date.now(),
          })
        return { success: false, reason: 'no_config' }
      }

      const userMessage: ChatMessage = edit
        ? { ...edit.original, content }
        : {
            id: generateId('user'),
            role: 'user',
            content,
            timestamp: Date.now(),
            toolCalls: [],
            entityRefs,
          }
      const response: ChatMessage = {
        id: generateId('ai'),
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        isStreaming: true,
        contentBlocks: skill ? [{ type: 'skill', skillId: skill.id, skillName: skill.name }] : [],
      }
      const index = edit?.index ?? target.messages.length
      const original = target.messages.splice(index, target.messages.length - index, userMessage, response)
      target.loaded = true
      try {
        options.onAccepted?.()
      } catch (error) {
        console.error('[AI] Failed to acknowledge accepted user message:', error)
      }

      const stream = createTurnStream(target, !!edit)
      let result: AgentStreamResult = { success: false }
      try {
        if (!aiChatId) {
          const title = content.slice(0, 50) + (content.length > 50 ? '...' : '')
          const conversation =
            kind === 'global'
              ? await useAIService().createGlobalAIChat(title, assistantId)
              : await useAIService().createAIChat(sessionId, title, assistantId)
          if (!isCurrent() || !bindCreatedChat(state, target, requestId, conversation.id)) {
            target.messages[index + 1].isStreaming = false
            return { success: false, reason: 'aborted' }
          }
          aiChatId = conversation.id
          target.assistantId = assistantId
        }
        params.aiChatId = aiChatId
        if (kind === 'session') {
          const owner = await getOwnerInfo(state)
          if (owner) params.ownerInfo = { ...owner }
          const mentioned = edit ? await resolveMentionedMembersFromContent(state, content) : members
          if (mentioned.length) params.mentionedMembers = mentioned
        }
        params.preprocessConfig = await buildReadySerializablePreprocessConfig()
        if (isCurrent()) {
          const agent = useAgentStreamService().runStream(params, (chunk) => {
            if (isCurrent()) stream.onChunk(chunk)
          })
          task.agentRequestId = agent.requestId
          result = await agent.promise
        }
      } catch (error) {
        result = { success: false, error: normalizeSerializedError(error) }
      }

      const aborted = !isCurrent() || !!result.result?.aborted
      const truncated = result.error?.name === 'OutputLimitError'
      if (edit && (aborted || (!result.success && !truncated))) {
        stream.discardPendingText()
        target.messages.splice(index, 2, ...original)
        setAgentPhase(target, aborted ? 'aborted' : 'error')
        if (!aborted) target.editNotice = 'failed'
        return { success: false, reason: aborted ? 'aborted' : 'error' }
      }
      const turn = stream.finish(result, aborted)
      if (!aiChatId) return { success: false, reason: aborted ? 'aborted' : 'error' }
      if (edit) {
        const saved = await saveEditedRound(target, aiChatId, edit.original.id, content, turn.message, turn.usage)
        if (!saved) return { success: false, reason: 'error' }
      } else {
        const saved = await saveAIChatMessages(
          aiChatId,
          userMessage,
          turn.message,
          turn.usage,
          turn.changedMemoryIds,
          turn.memoryProvenanceToken
        )
        if (!saved) return { success: false, reason: 'error' }
        Object.assign(target.messages[target.messages.length - 2], saved.userMessage)
        Object.assign(turn.message, saved.assistantMessage, { isStreaming: false })
      }
      if (aborted) return { success: false, reason: 'aborted' }
      return result.success ? { success: true } : { success: false, reason: 'error' }
    } catch (error) {
      if (edit) target.editNotice = 'failed'
      console.error('[AI] Failed to generate a turn:', error)
      return { success: false, reason: 'error' }
    } finally {
      target.currentToolStatus = null
      if (ownsTask()) activeTask.value = null
    }
  }

  async function saveAIChatMessages(
    aiChatId: string | null,
    userMsg: ChatMessage,
    aiMsg: ChatMessage,
    tokenUsage?: TokenUsage,
    changedMemoryIds: string[] = [],
    memoryProvenanceToken: string | null = null
  ): Promise<{ userMessage: ChatMessage; assistantMessage: ChatMessage } | null> {
    try {
      if (!aiChatId) {
        return null
      }

      const serializableContentBlocks = toSerializableContentBlocks(aiMsg.contentBlocks)
      const { userMessage: savedUserMessage, assistantMessage: savedAssistantMessage } =
        await useAIService().addMessagePair(
          aiChatId,
          { content: userMsg.content, entityRefs: userMsg.entityRefs },
          { content: aiMsg.content, contentBlocks: serializableContentBlocks, tokenUsage }
        )
      if (changedMemoryIds.length > 0) {
        try {
          if (!memoryProvenanceToken) throw new Error('Memory provenance token is missing')
          await useAIService().linkAIMemorySources({
            provenanceToken: memoryProvenanceToken,
            aiChatId,
            userMessageId: savedUserMessage.id,
            assistantMessageId: savedAssistantMessage.id,
            memoryIds: changedMemoryIds,
          })
        } catch (error) {
          reportError('AI memory source linking failed', error instanceof Error ? error.stack : undefined)
        }
      }
      return {
        userMessage: toRuntimeMessage(savedUserMessage),
        assistantMessage: toRuntimeMessage(savedAssistantMessage),
      }
    } catch (error) {
      console.error('[AI] 保存对话失败：', error)
      return null
    }
  }

  async function buildReadySerializablePreprocessConfig() {
    const preprocessConfig = settingsStore.aiPreprocessConfig
    if (shouldEnsureDesensitizeRulesBeforeSerialize(preprocessConfig)) {
      await settingsStore.ensureDesensitizeRules()
    }

    return buildSerializablePreprocessConfig(settingsStore.aiPreprocessConfig)
  }

  function normalizeMentionLookupText(value: string): string {
    return value
      .trim()
      .replace(/^[\s"'“”‘’([{<]+|[\s"'“”‘’)\]}>.,!?;:，。！？；：、]+$/g, '')
      .toLocaleLowerCase()
  }

  async function resolveMentionedMembersFromContent(
    state: AIChatSessionState,
    content: string
  ): Promise<MentionedMemberContext[]> {
    const mentionTokens = new Set<string>()
    for (const match of content.matchAll(/@([^\s@]+)/g)) {
      const token = normalizeMentionLookupText(match[1] ?? '')
      if (token) {
        mentionTokens.add(token)
      }
    }

    if (mentionTokens.size === 0) {
      return []
    }

    try {
      const members = await useDataService().getMembers(state.sessionId)
      const displayNameCounts = new Map<string, number>()
      members.forEach((member) => {
        const displayName = member.groupNickname || member.accountName || member.platformId
        displayNameCounts.set(displayName, (displayNameCounts.get(displayName) ?? 0) + 1)
      })

      const candidates = members.map((member) => {
        const displayName = member.groupNickname || member.accountName || member.platformId
        const insertName =
          (displayNameCounts.get(displayName) ?? 0) > 1 ? `${displayName}·${member.platformId}` : displayName
        const aliases = [...member.aliases]
        const lookupValues = [
          displayName,
          member.groupNickname || '',
          member.accountName || '',
          member.platformId,
          insertName,
          ...aliases,
        ]
          .map(normalizeMentionLookupText)
          .filter(Boolean)

        return {
          memberId: member.id,
          platformId: member.platformId,
          displayName,
          aliases,
          mentionText: `@${insertName}`,
          lookupValues,
        }
      })

      const selected: MentionedMemberContext[] = []
      const selectedIds = new Set<number>()
      for (const token of mentionTokens) {
        const candidate = candidates.find(
          (item) => !selectedIds.has(item.memberId) && item.lookupValues.includes(token)
        )
        if (!candidate) continue

        selectedIds.add(candidate.memberId)
        selected.push({
          memberId: candidate.memberId,
          platformId: candidate.platformId,
          displayName: candidate.displayName,
          aliases: candidate.aliases,
          mentionText: candidate.mentionText,
        })
      }

      return selected
    } catch (error) {
      console.error('[AI] Failed to resolve mentioned members for edited message:', error)
      return []
    }
  }

  async function saveEditedRound(
    targetBuffer: AIChatBuffer,
    targetAIChatId: string,
    userMessageId: string,
    content: string,
    generated: ChatMessage,
    tokenUsage?: TokenUsage
  ): Promise<boolean> {
    const service = useAIService()
    try {
      const saved = await service.replaceLatestMessageRound(targetAIChatId, {
        userMessageId,
        userContent: content,
        assistantMessage: {
          content: generated.content,
          contentBlocks: toSerializableContentBlocks(generated.contentBlocks),
          tokenUsage,
        },
      })
      targetBuffer.messages[targetBuffer.messages.length - 1] = {
        ...toRuntimeMessage(saved),
        dataSource: generated.dataSource,
        processDurationMs: generated.processDurationMs,
        isStreaming: false,
      }
    } catch {
      // A transport error may arrive after the transaction committed. Never replay the edit.
      try {
        const history = await service.getMessages(targetAIChatId)
        const savedUser = history.findLast((message) => message.role === 'user')
        targetBuffer.messages.splice(0, targetBuffer.messages.length, ...history.map(toRuntimeMessage))
        if (savedUser?.id !== userMessageId || savedUser.content !== content || history.at(-1)?.role !== 'assistant') {
          targetBuffer.editNotice = 'failed'
          return false
        }
      } catch {
        targetBuffer.loaded = false
        targetBuffer.editNotice = 'saveUnknown'
        return false
      }
    }
    try {
      targetBuffer.sessionTokenUsage = toTokenUsage(await service.getAIChatTokenUsage(targetAIChatId))
    } catch {
      targetBuffer.editNotice = 'usagePending'
    }
    return true
  }

  async function stopGeneration(chatKey: string): Promise<boolean> {
    const state = getSessionState(chatKey)
    const task = activeTask.value
    if (!state || task?.chatKey !== chatKey || task.aborted) return false
    const target = state.aiChatBuffers[task.aiChatId ?? DRAFT_AI_CHAT_KEY]
    task.aborted = true
    target.currentToolStatus = null
    setAgentPhase(target, 'aborted')

    if (task.agentRequestId) {
      try {
        await useAgentStreamService().abort(task.agentRequestId)
      } catch (error) {
        console.error('[AI] 中止 Agent 请求失败:', error)
      }
    }

    return true
  }

  async function stopActiveTask(): Promise<boolean> {
    if (!activeTask.value) return false
    return stopGeneration(activeTask.value.chatKey)
  }

  return {
    sessionStates,
    activeTask,
    ensureSessionState,
    ensureGlobalState,
    getSessionState,
    getActiveTaskState,
    isScopeBusy,
    isDisplayedChatGenerating,
    loadAIChat,
    focusAIChat,
    focusActiveTaskAIChat,
    resetToSelectorOnEnter,
    startNewAIChat,
    sendMessage,
    editMessageAndRegenerate,
    stopGeneration,
    stopActiveTask,
  }
})
