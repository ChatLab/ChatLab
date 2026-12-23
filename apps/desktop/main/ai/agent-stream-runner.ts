/**
 * Electron Agent stream runner — provides runAgentStream implementation
 * for the shared HTTP route context.
 */

import type {
  AgentStreamChunk,
  AgentCompletionInfo,
  LLMConfigStore,
  SemanticIndexRuntime,
  CrossChatAnalysisService,
  SessionRuntimeAdapter,
  AIMemoryService,
} from '@openchatlab/node-runtime'
import type { AgentStreamRequest } from '@openchatlab/http-routes'
import { getDefaultGeneralAssistantId } from '@openchatlab/shared-types'
import {
  resolveSessionToolAccess,
  resolveSessionSkill,
  loadSessionSnapshot,
  CHART_CAPABILITY_ANALYSIS_TOOLS,
  compressTurnHistory,
  validateAgentTarget,
  runSessionAgent,
  streamSimple,
  AgentEventHandler,
  DEFAULT_CONTEXT_COMPRESSION_CONFIG,
  formatAIError,
  initTokenizer,
  buildCrossChatToolContext,
  resolveCrossChatToolResultTokenBudget,
  runCrossChatAgent,
} from '@openchatlab/node-runtime'
import { createCrossChatAgentToolAdapters } from '@openchatlab/tools'
import { getAllTools, SESSION_CORE_TOOL_NAMES } from './tools'
import type { ToolContext } from './tools/types'
import * as assistantManager from './assistant/manager'
import * as skillManager from './skills/manager'
import { aiLogger, isDebugMode } from './logger'
import { createAgentError, serializeError } from './serialize-error'
import { getManager as getAIChatManager } from './chats'
import { t } from '../i18n'
import * as workerManager from '../worker/workerManager'
import { buildPiModel, getProviderInfo, type LLMProvider } from './llm'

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
      const context = buildCrossChatToolContext({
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
      const tools = createCrossChatAgentToolAdapters(context)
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
    const access = resolveSessionToolAccess(params, assistantManager.getAssistantConfig, {
      assistantId: getDefaultGeneralAssistantId(locale),
      autoSkillTools: [...CHART_CAPABILITY_ANALYSIS_TOOLS],
    })
    const { skillCtx, activateSkillTool } = resolveSessionSkill(params, access, skillManager, {
      allowedTools: access.allowedTools ?? [],
      coreToolNames: SESSION_CORE_TOOL_NAMES,
      includeBuiltinChart: true,
    })

    const canSemanticSearch = !!semanticIndexService && (await semanticIndexService.canSearch(sessionId))
    if (abortSignal.aborted) return
    const maxToolResultPercent = DEFAULT_CONTEXT_COMPRESSION_CONFIG.maxToolResultPercent ?? 50
    const maxToolResultTokens = Math.floor(resolvedContextWindow * (maxToolResultPercent / 100))

    const dataSnapshot = await loadSessionSnapshot((limit) => workerManager.getChatOverview(sessionId, limit), aiLogger)
    if (abortSignal.aborted) return
    const context: ToolContext = {
      sessionId,
      timeFilter: params.timeFilter,
      maxMessagesLimit: params.maxMessagesLimit,
      ownerInfo,
      locale: locale ?? 'zh-CN',
      preprocessConfig: params.preprocessConfig as ToolContext['preprocessConfig'],
      semanticIndexService,
      maxToolResultTokens,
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

    let tools
    try {
      tools = getAllTools(context, access.allowedTools, canSemanticSearch)
      if (activateSkillTool) tools.push(activateSkillTool)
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
      assistantSummary: access.assistantName ?? (canSemanticSearch ? access.assistantId : undefined),
      assistantSystemPrompt: access.assistantSystemPrompt,
      canSemanticSearch,
      ownerInfo,
      mentionedMembers,
      dataSnapshot,
      skillCtx,
      tools,
      isExplicitChartSkill: !!access.chartSkill,
      chartAutoMode: access.chartAutoMode,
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
