import type { AiLogger } from '../ai-logger'
import type { AIChatManager } from '../chats'
import { checkAndCompress, createCompressionLlmAdapter, DEFAULT_CONTEXT_COMPRESSION_CONFIG } from '../compression'
import type { EventHandlerConfig } from './event-handler'
import type { AgentCoreOptions, SimpleHistoryMessage } from './types'

export function validateAgentTarget(
  manager: AIChatManager,
  {
    aiChatId,
    chatKind = 'session',
    sessionId,
  }: { aiChatId: string; chatKind?: 'session' | 'global'; sessionId?: string }
): boolean {
  const chat = manager.getAIChat(aiChatId)
  return chat?.kind === chatKind && (chatKind === 'global' || chat.sessionId === sessionId)
}

export interface TurnHistoryOptions extends Pick<AgentCoreOptions, 'piModel' | 'apiKey' | 'abortSignal'> {
  aiChatId: string
  aiChatManager: AIChatManager
  historyLeafMessageId?: string | null
  onEvent: EventHandlerConfig['onChunk']
  logger?: Pick<AiLogger, 'info' | 'warn' | 'error'>
}

export async function compressTurnHistory(
  options: TurnHistoryOptions,
  systemPrompt: string,
  onCompressing: () => void
): Promise<void> {
  const { aiChatId, aiChatManager, historyLeafMessageId, piModel, apiKey, abortSignal, onEvent, logger } = options
  // null edits the first turn. Only an omitted leaf continues the active branch.
  if (historyLeafMessageId !== undefined || abortSignal?.aborted) return
  const result = await checkAndCompress(
    aiChatId,
    DEFAULT_CONTEXT_COMPRESSION_CONFIG,
    systemPrompt,
    createCompressionLlmAdapter({
      piModel,
      apiKey,
      onCompressing,
      onError: (error) => logger?.warn('Compression', 'LLM compression attempt failed', error),
    }),
    aiChatManager,
    logger,
    { signal: abortSignal }
  )
  if (result.compressed) {
    onEvent({
      type: 'compression_done',
      compressionResult: {
        summaryContent: result.summaryContent ?? '',
        tokensBefore: result.tokensBefore ?? 0,
        tokensAfter: result.tokensAfter ?? 0,
        timestamp: Date.now(),
      },
    })
  }
}

export function readTurnHistory(options: TurnHistoryOptions, scope: 'session' | 'global'): SimpleHistoryMessage[] {
  const { aiChatManager, aiChatId, historyLeafMessageId } = options
  try {
    return aiChatManager.getHistoryForAgent(aiChatId, undefined, historyLeafMessageId)
  } catch (error) {
    if (scope === 'global') throw error
    options.logger?.warn('Agent', 'Failed to load session history, using empty history', error)
    return []
  }
}
