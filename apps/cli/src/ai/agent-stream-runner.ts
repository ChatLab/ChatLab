/**
 * CLI Agent stream runner — provides runAgentStream implementation
 * for the shared HTTP route context.
 */

import type {
  DatabaseManager,
  AIChatManager,
  AgentStreamChunk,
  LLMConfigStore,
  SemanticIndexRuntime,
  CrossChatAnalysisService,
  SessionRuntimeAdapter,
  AIMemoryService,
} from '@openchatlab/node-runtime'
import {
  CHART_CAPABILITY_CORE_TOOLS,
  DEFAULT_CONTEXT_COMPRESSION_CONFIG,
  SkillManager,
  buildPiModel,
  createLlmRuntimeStores,
  resolveSessionToolAccess,
  resolveSessionSkill,
  loadSessionSnapshot,
  buildCrossChatToolContext,
  resolveCrossChatToolResultTokenBudget,
  runCrossChatAgent,
  runSessionAgent,
  validateAgentTarget,
  createAiTranslate,
} from '@openchatlab/node-runtime'
import { getChatOverview } from '@openchatlab/core'
import type { AgentStreamRequest } from '@openchatlab/http-routes'
import { createCrossChatAgentToolAdapters, selectSessionToolDefs } from '@openchatlab/tools'
import { adaptToolsForAgent } from './tool-adapter'
import { loadAssistantConfig } from './assistant-loader'
import { getServerAiLogger } from './logger'

function getAiDir(dbManager: DatabaseManager): string {
  const pathProvider = (dbManager as any)['pathProvider']
  if (!pathProvider) {
    throw Object.assign(new Error('PathProvider not available'), { statusCode: 500 })
  }
  return pathProvider.getAiDataDir()
}

export function createCliRunAgentStream(
  dbManager: DatabaseManager,
  aiChatManager: AIChatManager,
  options: {
    llmConfigStore?: LLMConfigStore
    semanticIndexService?: SemanticIndexRuntime
    crossChatAnalysisService?: CrossChatAnalysisService
    sessionAdapter?: SessionRuntimeAdapter
    memoryService?: AIMemoryService
  } = {}
): (params: AgentStreamRequest, onEvent: (chunk: AgentStreamChunk) => void, abortSignal: AbortSignal) => Promise<void> {
  const aiDataDir = getAiDir(dbManager)
  const llmConfigStore = options.llmConfigStore ?? createLlmRuntimeStores(aiDataDir).llmConfigStore
  const semanticIndexService = options.semanticIndexService

  return async (params, onEvent, abortSignal) => {
    const {
      userMessage,
      aiChatId,
      historyLeafMessageId,
      chatKind = 'session',
      sessionId = '',
      entityRefs,
      chatType,
      locale,
      ownerInfo,
      mentionedMembers,
      thinkingLevel,
    } = params

    if (!validateAgentTarget(aiChatManager, params)) {
      onEvent({
        type: 'error',
        error: { name: 'ValidationError', message: 'AI conversation does not match the requested target' },
      })
      onEvent({ type: 'done', isFinished: true })
      return
    }

    if (chatKind === 'session' && !sessionId) {
      onEvent({ type: 'error', error: { name: 'ValidationError', message: 'Session ID is required' } })
      onEvent({ type: 'done', isFinished: true })
      return
    }
    const llmConfig = llmConfigStore.getDefaultAssistantConfig()
    if (!llmConfig) {
      onEvent({ type: 'error', error: { name: 'ConfigError', message: 'LLM service not configured' } })
      onEvent({ type: 'done', isFinished: true })
      return
    }
    const piModel = buildPiModel(llmConfig)
    const maxToolResultPercent = DEFAULT_CONTEXT_COMPRESSION_CONFIG.maxToolResultPercent ?? 50
    const contextWindow = piModel.contextWindow ?? 128000
    const maxToolResultTokens = Math.floor(contextWindow * (maxToolResultPercent / 100))

    if (chatKind === 'global') {
      if (!options.crossChatAnalysisService || !options.sessionAdapter || !options.memoryService) {
        onEvent({ type: 'error', error: { name: 'RuntimeError', message: 'Cross-chat analysis is unavailable' } })
        onEvent({ type: 'done', isFinished: true })
        return
      }
      const context = buildCrossChatToolContext({
        analysisService: options.crossChatAnalysisService,
        sessionAdapter: options.sessionAdapter,
        locale,
        entityRefs,
        preprocessConfig: params.preprocessConfig,
        maxToolResultTokens: resolveCrossChatToolResultTokenBudget(contextWindow),
        memoryService: options.memoryService,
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
        apiKey: llmConfig.apiKey,
        tools,
        aiChatManager,
        memoryService: options.memoryService,
        onEvent,
        abortSignal,
        thinkingLevel: thinkingLevel as import('@openchatlab/core').ThinkingLevel | undefined,
        logger: getServerAiLogger() ?? undefined,
      })
      return
    }

    const db = (dbManager as any).open?.(sessionId)
    const access = resolveSessionToolAccess(params, (id) => loadAssistantConfig(aiDataDir, id))
    const canSemanticSearch = !!db && !!semanticIndexService && (await semanticIndexService.canSearch(sessionId))
    const filteredToolDefs = selectSessionToolDefs({
      allowedAnalysisTools: access.allowedTools ?? null,
      chartCoreTools: access.chartSkill ? CHART_CAPABILITY_CORE_TOOLS : undefined,
      canSemanticSearch,
    })

    const agentTools = db
      ? adaptToolsForAgent(
          filteredToolDefs,
          () => ({
            db,
            sessionId,
            locale,
            semanticIndexService,
            preprocessConfig: params.preprocessConfig,
            ownerPlatformId: ownerInfo?.platformId,
            timeFilter: params.timeFilter,
            maxMessagesLimit: params.maxMessagesLimit,
          }),
          { maxToolResultTokens, locale }
        )
      : []

    const skillMgr = new SkillManager(aiDataDir)
    skillMgr.init()
    const { skillCtx, activateSkillTool } = resolveSessionSkill(params, access, skillMgr, {
      allowedTools: agentTools.map((tool) => tool.name),
      coreToolNames: new Set<string>(CHART_CAPABILITY_CORE_TOOLS),
      includeBuiltinChart: access.chartAutoMode === 'aggressive',
    })
    if (activateSkillTool) agentTools.push(activateSkillTool)
    const logger = getServerAiLogger() ?? undefined
    const dataSnapshot = db ? await loadSessionSnapshot((limit) => getChatOverview(db, limit), logger) : undefined

    await runSessionAgent({
      userMessage,
      aiChatId,
      historyLeafMessageId,
      chatType,
      locale,
      assistantSystemPrompt: access.assistantSystemPrompt,
      canSemanticSearch,
      skillCtx,
      tools: agentTools,
      piModel,
      apiKey: llmConfig.apiKey,
      t: createAiTranslate(locale),
      logger,
      aiChatManager,
      onEvent,
      abortSignal,
      ownerInfo,
      mentionedMembers,
      dataSnapshot,
      thinkingLevel: thinkingLevel as import('@openchatlab/core').ThinkingLevel | undefined,
      chartAutoMode: access.chartAutoMode,
    })
  }
}
