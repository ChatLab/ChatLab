/**
 * Electron Agent stream runner — provides runAgentStream implementation
 * for the shared HTTP route context.
 */

import type {
  AgentStreamChunk,
  SkillContext,
  AgentCompletionInfo,
  LLMConfigStore,
  SemanticIndexRuntime,
  CrossChatAnalysisService,
  SessionRuntimeAdapter,
  AIMemoryService,
} from '@openchatlab/node-runtime'
import type { AgentStreamRequest } from '@openchatlab/http-routes'
import { getDefaultGeneralAssistantId, type ChartAutoMode } from '@openchatlab/shared-types'
import {
  buildSkillMenuWithBuiltinChart,
  CHART_CAPABILITY_ANALYSIS_TOOLS,
  compressTurnHistory,
  validateAgentTarget,
  runSessionAgent,
  streamSimple,
  AgentEventHandler,
  DEFAULT_CONTEXT_COMPRESSION_CONFIG,
  createDataSnapshotFromOverview,
  formatAIError,
  getAllowedBuiltinToolsForChartAutoSkill,
  getChartCapabilitySkill,
  initTokenizer,
  resolveChartRuntimeForRequest,
  resolveCrossChatToolResultTokenBudget,
  buildSemanticSearchGuidance,
  runCrossChatAgent,
} from '@openchatlab/node-runtime'
import { getAllTools, createActivateSkillTool } from './tools'
import type { ToolContext } from './tools/types'
import * as assistantManager from './assistant/manager'
import type { AssistantConfig } from '@openchatlab/node-runtime'
import * as skillManager from './skills/manager'
import { aiLogger, isDebugMode } from './logger'
import { createAgentError, serializeError } from './serialize-error'
import { getManager as getAIChatManager } from './chats'
import { t } from '../i18n'
import * as workerManager from '../worker/workerManager'
import { buildPiModel, getProviderInfo, type LLMProvider } from './llm'
import { createElectronCrossChatTools } from './cross-chat-tool-adapter'

const DEFAULT_CONTEXT_WINDOW = 128000

function resolveProviderName(provider?: LLMProvider): string {
  if (provider === 'openai-compatible') return t('llm.genericProviderName')
  return provider ? getProviderInfo(provider)?.name || provider : t('llm.genericProviderName')
}

export function createElectronRunAgentStream(
  llmConfigStore: LLMConfigStore,
  semanticIndexService?: SemanticIndexRuntime,
  crossChatOptions?: {
    analysisService: CrossChatAnalysisService
    sessionAdapter: SessionRuntimeAdapter
    memoryService: AIMemoryService
  }
): (params: AgentStreamRequest, onEvent: (chunk: AgentStreamChunk) => void, abortSignal: AbortSignal) => Promise<void> {
  return async (params, onEvent, abortSignal) => {
    const {
      userMessage,
      aiChatId,
      historyLeafMessageId,
      chatKind = 'session',
      sessionId,
      entityRefs,
      chatType,
      locale,
      assistantId,
      skillId,
      enableAutoSkill,
      chartAutoMode,
      ownerInfo,
      mentionedMembers,
      thinkingLevel,
    } = params

    // 确保 tokenizer rank 表已加载（compression + agent 路径均依赖）
    await initTokenizer()

    const aiChatManager = getAIChatManager()
    if (!validateAgentTarget(aiChatManager, params)) {
      onEvent({
        type: 'error',
        error: { name: 'ValidationError', message: 'AI conversation does not match the requested target' },
      })
      return
    }

    const requestId = `internal_${Date.now()}`

    aiLogger.info('AgentStream', `Agent stream request: ${requestId}`, {
      userMessageLength: userMessage.length,
      sessionId,
      aiChatId,
      chatType: chatType ?? 'group',
      assistantId: assistantId ?? '(none)',
      skillId: skillId ?? '(none)',
      enableAutoSkill: enableAutoSkill ?? false,
    })

    const activeAIConfig = llmConfigStore.getDefaultAssistantConfig()
    if (!activeAIConfig) {
      onEvent({ type: 'error', error: { name: 'ConfigError', message: t('llm.notConfigured') } })
      return
    }
    const piModel = buildPiModel(activeAIConfig)
    const resolvedContextWindow = piModel.contextWindow || DEFAULT_CONTEXT_WINDOW

    if (chatKind === 'global') {
      if (!crossChatOptions) {
        onEvent({ type: 'error', error: { name: 'RuntimeError', message: 'Cross-chat analysis is unavailable' } })
        return
      }
      const tools = createElectronCrossChatTools({
        analysisService: crossChatOptions.analysisService,
        sessionAdapter: crossChatOptions.sessionAdapter,
        locale,
        entityRefs,
        preprocessConfig: params.preprocessConfig,
        maxToolResultTokens: resolveCrossChatToolResultTokenBudget(resolvedContextWindow),
        memoryService: crossChatOptions.memoryService,
        aiChatId,
        reportMemoryChange: (memoryId) => onEvent({ type: 'memory_change', memoryId }),
      })
      await runCrossChatAgent({
        userMessage,
        entityRefs,
        aiChatId,
        historyLeafMessageId,
        locale,
        piModel,
        apiKey: activeAIConfig.apiKey,
        tools,
        aiChatManager,
        memoryService: crossChatOptions.memoryService,
        onEvent,
        abortSignal,
        thinkingLevel: thinkingLevel as import('@openchatlab/core').ThinkingLevel | undefined,
        logger: aiLogger,
      })
      return
    }

    if (!sessionId) {
      onEvent({ type: 'error', error: { name: 'ValidationError', message: 'Session ID is required' } })
      return
    }

    if (historyLeafMessageId === undefined) {
      try {
        const prompt = assistantId ? assistantManager.getAssistantConfig(assistantId)?.systemPrompt : undefined
        await compressTurnHistory(
          {
            aiChatId,
            aiChatManager,
            historyLeafMessageId,
            piModel,
            apiKey: activeAIConfig.apiKey,
            abortSignal,
            onEvent,
            logger: aiLogger,
          },
          prompt ?? '',
          () => new AgentEventHandler({ onChunk: onEvent, context: {}, systemPrompt: '' }).emitStatus('compressing', [])
        )
      } catch (error) {
        aiLogger.warn('AgentStream', `Compression failed: ${requestId}`, error)
      }
    }

    if (abortSignal.aborted) return
    const defaultAssistantId = getDefaultGeneralAssistantId(locale)
    let resolvedAssistantId = assistantId || defaultAssistantId
    let assistantConfig: AssistantConfig | undefined =
      assistantManager.getAssistantConfig(resolvedAssistantId) ?? undefined
    if (!assistantConfig && resolvedAssistantId !== defaultAssistantId) {
      resolvedAssistantId = defaultAssistantId
      assistantConfig = assistantManager.getAssistantConfig(defaultAssistantId) ?? undefined
    }

    let skillCtx: SkillContext | undefined
    const resolvedChartAutoMode: ChartAutoMode = chartAutoMode ?? 'suggest'
    const chartRuntime = resolveChartRuntimeForRequest({
      skillId,
      userMessage,
      locale,
      assistantAllowedTools: assistantConfig?.allowedBuiltinTools,
      enableAutoDetection: enableAutoSkill === true,
      chartAutoMode: resolvedChartAutoMode,
    })
    if (chartRuntime.isChartCapability) {
      const chartSkill = chartRuntime.skillDef ?? getChartCapabilitySkill(locale ?? 'zh-CN')
      skillCtx = { skillDef: chartSkill }
      assistantConfig = {
        ...(assistantConfig ?? {
          id: resolvedAssistantId,
          name: resolvedAssistantId,
          systemPrompt: '',
          presetQuestions: [],
        }),
        allowedBuiltinTools: chartRuntime.allowedBuiltinTools,
      }
    } else if (skillId) {
      const skillDef = skillManager.getSkillConfig(skillId) ?? undefined
      if (skillDef) {
        skillCtx = { skillDef }
      }
    } else if (enableAutoSkill) {
      const effectiveChatType = chatType ?? 'group'
      const autoSkillAllowedTools =
        resolvedChartAutoMode === 'explicit'
          ? (assistantConfig?.allowedBuiltinTools ?? [...CHART_CAPABILITY_ANALYSIS_TOOLS])
          : (getAllowedBuiltinToolsForChartAutoSkill(assistantConfig?.allowedBuiltinTools) ?? [
              ...CHART_CAPABILITY_ANALYSIS_TOOLS,
            ])
      assistantConfig = {
        ...(assistantConfig ?? {
          id: resolvedAssistantId,
          name: resolvedAssistantId,
          systemPrompt: '',
          presetQuestions: [],
        }),
        allowedBuiltinTools: autoSkillAllowedTools,
      }
      const allowedTools = autoSkillAllowedTools
      const baseMenu = skillManager.getSkillMenu(effectiveChatType, allowedTools)
      const menu =
        resolvedChartAutoMode === 'aggressive'
          ? buildSkillMenuWithBuiltinChart(baseMenu, locale, allowedTools)
          : baseMenu
      if (menu) {
        skillCtx = { skillMenu: menu }
      }
    }

    // 语义检索按需暴露：工具可用时向 system prompt 加简短引导（实际检索由 LLM 调用工具触发）。
    const canSemanticSearch = !!semanticIndexService && (await semanticIndexService.canSearch(sessionId))
    if (abortSignal.aborted) return
    if (canSemanticSearch) {
      const baseSystemPrompt = assistantConfig?.systemPrompt ?? ''
      assistantConfig = {
        ...(assistantConfig ?? {
          id: resolvedAssistantId,
          name: resolvedAssistantId,
          systemPrompt: '',
          presetQuestions: [],
        }),
        systemPrompt: [baseSystemPrompt, buildSemanticSearchGuidance(locale)].filter(Boolean).join('\n\n'),
      }
    }

    const maxToolResultPercent = DEFAULT_CONTEXT_COMPRESSION_CONFIG.maxToolResultPercent ?? 50
    const maxToolResultTokens = Math.floor(resolvedContextWindow * (maxToolResultPercent / 100))

    let dataSnapshot: ToolContext['dataSnapshot'] | undefined
    try {
      dataSnapshot = createDataSnapshotFromOverview(await workerManager.getChatOverview(sessionId, 10))
    } catch (error) {
      aiLogger.warn('AgentStream', `Failed to load data snapshot: ${requestId}`, { error: String(error) })
    }

    if (abortSignal.aborted) return
    const context: ToolContext = {
      sessionId,
      aiChatId,
      historyLeafMessageId,
      timeFilter: params.timeFilter,
      maxMessagesLimit: params.maxMessagesLimit,
      ownerInfo,
      mentionedMembers,
      locale: locale ?? 'zh-CN',
      preprocessConfig: params.preprocessConfig as ToolContext['preprocessConfig'],
      semanticIndexService,
      maxToolResultTokens,
      dataSnapshot,
      abortSignal,
    }

    let lastRequestPayload: unknown
    const streamFn: typeof streamSimple = (model, input, options) =>
      streamSimple(model, input, {
        ...options,
        onPayload: (payload, requestModel) => {
          lastRequestPayload = payload
          return options?.onPayload?.(payload, requestModel)
        },
      })
    const formatError = (cause: unknown, completion?: AgentCompletionInfo) => {
      const error = createAgentError(cause, completion, piModel, lastRequestPayload)
      const details = serializeError(error, activeAIConfig.provider)
      details.friendlyMessage = formatAIError(error, {
        providerName: resolveProviderName(activeAIConfig.provider),
        rawErrorLabel: t('llm.rawErrorLabel'),
      })
      if (!details.url && activeAIConfig.baseUrl) details.url = activeAIConfig.baseUrl
      return { error: details, isFinished: true }
    }

    const allowedTools = assistantConfig?.allowedBuiltinTools
    let tools
    try {
      tools = await getAllTools(context, allowedTools)
      if (skillCtx?.skillMenu && !skillCtx.skillDef) {
        tools.push(createActivateSkillTool(chatType ?? 'group', allowedTools, locale))
      }
    } catch (error) {
      if (abortSignal.aborted || (error instanceof Error && error.name === 'AbortError')) return
      aiLogger.error('AgentStream', `Tool preparation failed: ${requestId}`, error)
      onEvent({ type: 'error', ...formatError(error) })
      onEvent({ type: 'done', isFinished: true })
      return
    }
    if (abortSignal.aborted) return
    await runSessionAgent({
      userMessage,
      aiChatId,
      historyLeafMessageId,
      aiChatManager,
      chatType,
      locale,
      t,
      piModel,
      apiKey: activeAIConfig.apiKey,
      abortSignal,
      logger: aiLogger,
      historyMode: 'read-after-planning',
      thinkingLevel: thinkingLevel as import('@openchatlab/core').ThinkingLevel | undefined,
      assistantSummary: assistantConfig?.name,
      assistantSystemPrompt: assistantConfig?.systemPrompt,
      ownerInfo,
      mentionedMembers,
      dataSnapshot,
      skillCtx,
      tools,
      isExplicitChartSkill: chartRuntime.isChartCapability,
      chartAutoMode: resolvedChartAutoMode,
      eventHandlerContext: { timeFilter: params.timeFilter, maxMessagesLimit: params.maxMessagesLimit },
      diagnostics: {
        streamFn,
        statusBeforeError: true,
        formatError,
        onConvertToLlm: isDebugMode()
          ? (messages) =>
              aiLogger.debug('Agent', 'Prepared model request', { requestId, messageCount: messages.length })
          : undefined,
      },
      onEvent: (chunk) => {
        if (!abortSignal.aborted) onEvent(chunk)
      },
    })
  }
}
