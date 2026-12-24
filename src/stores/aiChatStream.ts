import type { AgentRuntimeStatus, SerializedErrorInfo, TokenUsage } from '@openchatlab/shared-types'
import type { AgentStreamChunk, AgentStreamResult } from '@/services/ai-stream/types'
import type { AIChatBuffer, ChatMessage, ContentBlock } from './aiChat'
import { persistProcessDurationMs } from './aiChatContentBlocks'
import { createToolLifecycleTracker } from './aiToolLifecycle'
import { applyQueuedStreamTextDeltas, createAIStreamTextBatcher } from './aiChatStreamBatcher'
import { type ChartPayload, extractToolResultText, truncateToolResultText } from '@openchatlab/core'
import {
  createRenderOnlyToolPendingBlock,
  extractChartPayloads,
  finishRenderOnlyToolResultBlocks,
  isRenderOnlyTool,
  toChartContentBlocks,
  toRenderOnlyToolErrorBlock,
} from './aiChatChartBlocks'
import { extractEvidencePayload, toEvidenceContentBlock } from './aiChatEvidenceBlocks'
import { extractCrossChatEvidencePayload, toCrossChatEvidenceContentBlock } from './aiChatCrossChatEvidenceBlocks'
import {
  appendPlanDraftDelta,
  removePlanDraftBlocks,
  replacePlanDraftWithPlan,
  type PlanBlockStatus,
  type PlanContentBlock,
} from '@/services/ai/planBlocks'

export function normalizeSerializedError(error: unknown): SerializedErrorInfo {
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>
    return {
      name: typeof record.name === 'string' ? record.name : null,
      message: typeof record.message === 'string' ? record.message : '未知错误',
      stack: typeof record.stack === 'string' ? record.stack : null,
      statusCode: typeof record.statusCode === 'number' ? record.statusCode : null,
      url: typeof record.url === 'string' ? record.url : null,
      responseBody: typeof record.responseBody === 'string' ? record.responseBody : null,
      responseHeaders:
        record.responseHeaders && typeof record.responseHeaders === 'object'
          ? (record.responseHeaders as Record<string, string>)
          : null,
      requestBody: typeof record.requestBody === 'string' ? record.requestBody : null,
      cause: typeof record.cause === 'string' ? record.cause : null,
      provider: typeof record.provider === 'string' ? record.provider : null,
      friendlyMessage: typeof record.friendlyMessage === 'string' ? record.friendlyMessage : null,
    }
  }
  return { name: null, message: error ? String(error) : '未知错误', stack: null }
}

function buildFallbackAgentStatus(buffer: AIChatBuffer): AgentRuntimeStatus {
  return {
    phase: 'preparing',
    round: 0,
    toolsUsed: buffer.toolsUsedInCurrentRound.length,
    contextTokens: 0,
    totalUsage: { ...buffer.sessionTokenUsage },
    updatedAt: Date.now(),
  }
}

export function setAgentPhase(
  buffer: AIChatBuffer,
  phase: AgentRuntimeStatus['phase'],
  extra?: Partial<AgentRuntimeStatus>
): void {
  const base = buffer.agentStatus ? { ...buffer.agentStatus } : buildFallbackAgentStatus(buffer)
  buffer.agentStatus = {
    ...base,
    ...extra,
    phase,
    updatedAt: Date.now(),
  }
}

// Only the target buffer follows a stream. The displayed conversation can change at any time.
export function createTurnStream(targetBuffer: AIChatBuffer, editing: boolean) {
  let aiMessageIndex = targetBuffer.messages.length - 1
  const toolLifecycle = createToolLifecycleTracker()
  const changedMemoryIds = new Set<string>()
  let memoryProvenanceToken: string | null = null
  let usage: TokenUsage | undefined
  let hasStreamError = false
  let currentTurnFirstContentAt: number | undefined

  const applyAIMessageUpdates = (updates: Partial<ChatMessage>) => {
    targetBuffer.messages[aiMessageIndex] = { ...targetBuffer.messages[aiMessageIndex], ...updates }
  }

  const appendThinkImmediately = (text: string, tag?: string, durationMs?: number) => {
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    const thinkTag = tag || 'think'
    const lastBlock = blocks[blocks.length - 1]
    let targetBlock: ContentBlock | undefined = lastBlock
    if (lastBlock && lastBlock.type === 'think' && lastBlock.tag === thinkTag) {
      lastBlock.text += text
    } else if (text.trim().length > 0) {
      targetBlock = { type: 'think', tag: thinkTag, text }
      blocks.push(targetBlock)
    } else if (durationMs !== undefined) {
      for (let index = blocks.length - 1; index >= 0; index--) {
        const block = blocks[index]
        if (block.type === 'think' && block.tag === thinkTag) {
          targetBlock = block
          break
        }
      }
    }
    if (durationMs !== undefined && targetBlock && targetBlock.type === 'think') {
      targetBlock.durationMs = durationMs
    }
    applyAIMessageUpdates({ contentBlocks: [...blocks] })
  }

  const streamTextBatcher = createAIStreamTextBatcher((deltas) => {
    const message = targetBuffer.messages[aiMessageIndex]
    const applied = applyQueuedStreamTextDeltas(message, deltas)
    if (!applied) return
    applyAIMessageUpdates({
      content: applied.content,
      contentBlocks: applied.contentBlocks as ContentBlock[],
    })
  })

  const flushPendingText = () => streamTextBatcher.flush()
  const discardPendingText = () => streamTextBatcher.cancel()

  const settleProcessDuration = (endTime = Date.now()) => {
    flushPendingText()
    const message = targetBuffer.messages[aiMessageIndex]
    if (!message || message.processDurationMs !== undefined) return
    const durationMs = Math.max(0, endTime - message.timestamp)
    applyAIMessageUpdates({
      processDurationMs: durationMs,
      contentBlocks: persistProcessDurationMs(message.contentBlocks, durationMs),
    })
  }

  const appendTextToBlocks = (text: string) => {
    if (!text) return
    if (text.trim().length > 0 && currentTurnFirstContentAt === undefined) {
      currentTurnFirstContentAt = Date.now()
    }
    streamTextBatcher.push({ type: 'content', content: text })
  }

  const completeTurn = (hadToolCalls: boolean) => {
    flushPendingText()
    const firstContentAt = currentTurnFirstContentAt
    currentTurnFirstContentAt = undefined
    if (!hadToolCalls && firstContentAt !== undefined) settleProcessDuration(firstContentAt)
  }

  const appendThinkToBlocks = (text: string, tag?: string, durationMs?: number) => {
    if (!text && durationMs === undefined) return
    if (text) streamTextBatcher.push({ type: 'think', content: text, thinkTag: tag })
    if (durationMs !== undefined) {
      flushPendingText()
      appendThinkImmediately('', tag, durationMs)
    }
  }

  const appendBlocks = (...added: ContentBlock[]) => {
    if (!added.length) return
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    applyAIMessageUpdates({ contentBlocks: [...blocks, ...added] })
  }

  const appendPlanDraftToBlocks = (delta: string) => {
    if (!delta) return
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    applyAIMessageUpdates({ contentBlocks: [...appendPlanDraftDelta(blocks, delta)] })
  }

  const appendPlanToBlocks = (plan: PlanContentBlock) => {
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    applyAIMessageUpdates({ contentBlocks: [...replacePlanDraftWithPlan(blocks, plan)] })
  }

  const removePlanDraftsFromBlocks = () => {
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    applyAIMessageUpdates({ contentBlocks: [...removePlanDraftBlocks(blocks)] })
  }

  const updatePlanBlockStatus = (status: PlanBlockStatus) => {
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    for (let index = blocks.length - 1; index >= 0; index--) {
      const block = blocks[index]
      if (block.type === 'plan') {
        block.status = status
        break
      }
    }
    applyAIMessageUpdates({ contentBlocks: [...blocks] })
  }

  const addToolBlock = (toolName: string, params?: Record<string, unknown>, toolCallId?: string) => {
    if (isRenderOnlyTool(toolName)) {
      const pending = createRenderOnlyToolPendingBlock(toolName, params, toolCallId)
      if (pending) appendBlocks(pending)
      return
    }
    appendBlocks({
      type: 'tool',
      tool: { name: toolName, displayName: toolName, status: 'running', params, toolCallId },
    })
  }

  const updateRenderOnlyToolResult = (
    toolName: string,
    toolCallId: string | undefined,
    charts: ChartPayload[],
    errorBlock: ReturnType<typeof toRenderOnlyToolErrorBlock>
  ) => {
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []

    applyAIMessageUpdates({
      contentBlocks: finishRenderOnlyToolResultBlocks(blocks, toolName, toolCallId, charts, errorBlock),
    })
  }

  const updateToolBlockStatus = (
    toolName: string,
    status: 'done' | 'error',
    completion?: { toolCallId?: string; result?: string; displayResult?: string; isError?: boolean }
  ) => {
    flushPendingText()
    const blocks = targetBuffer.messages[aiMessageIndex].contentBlocks || []
    const isRunningTool = (block: ContentBlock): block is Extract<ContentBlock, { type: 'tool' }> =>
      block.type === 'tool' && block.tool.status === 'running'
    // 优先按 toolCallId 精确匹配（支持同名工具并行调用），找不到再按名称回退
    let target: Extract<ContentBlock, { type: 'tool' }> | undefined
    if (completion?.toolCallId) {
      for (let index = blocks.length - 1; index >= 0; index--) {
        const block = blocks[index]
        if (isRunningTool(block) && block.tool.toolCallId === completion.toolCallId) {
          target = block
          break
        }
      }
    }
    if (!target) {
      for (let index = blocks.length - 1; index >= 0; index--) {
        const block = blocks[index]
        if (isRunningTool(block) && block.tool.name === toolName) {
          target = block
          break
        }
      }
    }
    if (target) {
      target.tool.status = status
      if (completion?.result !== undefined) target.tool.result = completion.result
      if (completion?.displayResult !== undefined) target.tool.displayResult = completion.displayResult
      if (completion?.isError !== undefined) target.tool.isError = completion.isError
    }
    applyAIMessageUpdates({ contentBlocks: [...blocks] })
  }

  function interruptBlocks() {
    settleProcessDuration()
    removePlanDraftsFromBlocks()
    updatePlanBlockStatus('skipped')
    for (const block of targetBuffer.messages[aiMessageIndex].contentBlocks || []) {
      if (block.type === 'tool' && block.tool.status === 'running') block.tool.status = 'error'
    }
    toolLifecycle.clear()
    targetBuffer.currentToolStatus = null
  }

  function fail(error: unknown) {
    if (hasStreamError) return
    hasStreamError = true
    interruptBlocks()
    appendBlocks({ type: 'error', error: normalizeSerializedError(error) })
    setAgentPhase(targetBuffer, 'error')
  }

  function onChunk(chunk: AgentStreamChunk) {
    switch (chunk.type) {
      case 'content':
        if (chunk.content) {
          targetBuffer.currentToolStatus = toolLifecycle.current()
          appendTextToBlocks(chunk.content)
        }
        break

      case 'think':
        if (chunk.content) {
          appendThinkToBlocks(chunk.content, chunk.thinkTag)
        } else if (chunk.thinkDurationMs !== undefined) {
          appendThinkToBlocks('', chunk.thinkTag, chunk.thinkDurationMs)
        }
        break

      case 'tool_start':
        if (chunk.toolName) {
          targetBuffer.currentToolStatus = toolLifecycle.start({
            name: chunk.toolName,
            toolCallId: chunk.toolCallId,
          })
          targetBuffer.toolsUsedInCurrentRound.push(chunk.toolName)
          addToolBlock(chunk.toolName, chunk.toolParams, chunk.toolCallId)
        }
        break

      case 'tool_update':
        flushPendingText()
        if (chunk.toolName && chunk.toolProgress) {
          targetBuffer.currentToolStatus = toolLifecycle.update({
            name: chunk.toolName,
            toolCallId: chunk.toolCallId,
            progress: chunk.toolProgress,
          })
        }
        break

      case 'tool_result':
        if (chunk.toolName) {
          const charts = extractChartPayloads(chunk.toolResult)
          const renderOnlyError = toRenderOnlyToolErrorBlock(chunk.toolName, chunk.toolResult)
          if (isRenderOnlyTool(chunk.toolName)) {
            updateRenderOnlyToolResult(chunk.toolName, chunk.toolCallId, charts, renderOnlyError)
          } else {
            appendBlocks(...toChartContentBlocks(charts))
          }
          const evidence = extractEvidencePayload(chunk.toolResult)
          if (evidence) {
            appendBlocks(toEvidenceContentBlock(evidence))
          }
          const crossChatEvidence = extractCrossChatEvidencePayload(chunk.toolResult)
          if (crossChatEvidence) {
            appendBlocks(toCrossChatEvidenceContentBlock(crossChatEvidence))
          }
          if (renderOnlyError && !isRenderOnlyTool(chunk.toolName)) appendBlocks(renderOnlyError)
          const toolFailed = renderOnlyError !== null || chunk.toolIsError === true
          if (!isRenderOnlyTool(chunk.toolName)) {
            const resultText = extractToolResultText(chunk.toolResult)
            updateToolBlockStatus(chunk.toolName, toolFailed ? 'error' : 'done', {
              toolCallId: chunk.toolCallId,
              result: truncateToolResultText(resultText),
              displayResult: resultText,
              isError: chunk.toolIsError,
            })
          }
          targetBuffer.currentToolStatus = toolLifecycle.finish({
            name: chunk.toolName,
            toolCallId: chunk.toolCallId,
            status: toolFailed ? 'error' : 'done',
          })
        }
        break

      case 'plan_delta':
        if (chunk.planDelta) {
          appendPlanDraftToBlocks(chunk.planDelta)
        }
        break

      case 'memory_change':
        if (chunk.memoryId) changedMemoryIds.add(chunk.memoryId)
        if (chunk.provenanceToken) memoryProvenanceToken = chunk.provenanceToken
        break

      case 'plan':
        if (chunk.plan) {
          appendPlanToBlocks(chunk.plan)
          updatePlanBlockStatus('executing')
        }
        break

      case 'plan_skipped':
        removePlanDraftsFromBlocks()
        break

      case 'turn_end':
        completeTurn(Boolean(chunk.hadToolCalls))
        break

      case 'status':
        flushPendingText()
        if (
          chunk.status &&
          (!targetBuffer.agentStatus || chunk.status.updatedAt >= targetBuffer.agentStatus.updatedAt)
        ) {
          targetBuffer.agentStatus = chunk.status
        }
        break

      case 'compression_done':
        flushPendingText()
        if (!editing && chunk.compressionResult) {
          const summaryMsg: ChatMessage = {
            id: `summary-${Date.now()}`,
            role: 'summary',
            content: chunk.compressionResult.summaryContent,
            timestamp: chunk.compressionResult.timestamp,
          }
          // Compression is persisted before the in-flight user/assistant pair.
          const insertIdx = Math.max(0, targetBuffer.messages.length - 2)
          targetBuffer.messages.splice(insertIdx, 0, summaryMsg)
          aiMessageIndex++
        }
        break

      case 'done':
        settleProcessDuration()
        toolLifecycle.clear()
        targetBuffer.currentToolStatus = null
        if (!hasStreamError) updatePlanBlockStatus('done')
        if (chunk.usage) {
          usage = { ...chunk.usage }
          if (!editing)
            targetBuffer.sessionTokenUsage = {
              promptTokens: targetBuffer.sessionTokenUsage.promptTokens + chunk.usage.promptTokens,
              completionTokens: targetBuffer.sessionTokenUsage.completionTokens + chunk.usage.completionTokens,
              totalTokens: targetBuffer.sessionTokenUsage.totalTokens + chunk.usage.totalTokens,
              cacheReadTokens: targetBuffer.sessionTokenUsage.cacheReadTokens + chunk.usage.cacheReadTokens,
              cacheWriteTokens: targetBuffer.sessionTokenUsage.cacheWriteTokens + chunk.usage.cacheWriteTokens,
            }
        }
        setAgentPhase(
          targetBuffer,
          hasStreamError ? 'error' : 'completed',
          chunk.usage ? { totalUsage: chunk.usage } : undefined
        )
        break

      case 'error':
        fail(chunk.error)
        break
    }
  }

  function finish(result: AgentStreamResult, aborted: boolean) {
    flushPendingText()
    if (aborted) {
      appendTextToBlocks('\n\n_（已停止生成）_')
      interruptBlocks()
      setAgentPhase(targetBuffer, 'aborted')
    } else if (!result.success) {
      fail(result.error)
    }
    settleProcessDuration()
    applyAIMessageUpdates({
      isStreaming: false,
      ...(result.result && (result.success || result.error?.name === 'OutputLimitError')
        ? {
            dataSource: { toolsUsed: result.result.toolsUsed, toolRounds: result.result.toolRounds },
          }
        : {}),
    })
    return {
      message: targetBuffer.messages[aiMessageIndex],
      usage,
      changedMemoryIds: [...changedMemoryIds],
      memoryProvenanceToken,
    }
  }
  return { onChunk, finish, discardPendingText }
}
