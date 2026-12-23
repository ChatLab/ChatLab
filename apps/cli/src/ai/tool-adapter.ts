/**
 * 工具适配层
 *
 * 将 @openchatlab/tools 的 ToolDefinition 适配为 @earendil-works/pi-agent-core 的 AgentTool 格式。
 * 消息类工具返回 rawMessages 时自动执行预处理管道（清洗、去噪、脱敏、截断、格式化）。
 */

import type { ToolDefinition, SemanticSearchToolService, RawMessage, ToolTimeRange } from '@openchatlab/tools'
import { CoreDataProvider, createSessionAgentToolAdapters } from '@openchatlab/tools'
import type { DatabaseAdapter, BatchSegmentOptions, SupportedLocale } from '@openchatlab/core'
import {
  applyPreprocessingPipeline,
  batchSegmentWithFrequency,
  preprocessMessages,
  type AgentTool,
  type PreprocessableMessage,
  type PreprocessConfig,
  createChartSchemaGateState,
  wrapWithChartSchemaGate,
} from '@openchatlab/node-runtime'
import { getServerAiLogger } from './logger'

const DEFAULT_MAX_TOOL_RESULT_TOKENS = 8000

export interface ServerToolContext {
  db: DatabaseAdapter
  sessionId: string
  locale?: string
  /** 语义检索窄接口（仅当前会话可检索时由 runner 注入） */
  semanticIndexService?: SemanticSearchToolService
  /** 预处理配置（脱敏/匿名化/清洗） */
  preprocessConfig?: Record<string, unknown>
  /** 当前用户平台 id（昵称匿名化 owner 识别） */
  ownerPlatformId?: string
  /** 会话时间范围筛选（来自请求参数，供证据类工具继承） */
  timeFilter?: ToolTimeRange
  /** 关键词搜索消息条数上限 */
  maxMessagesLimit?: number
}

export interface AdaptToolsOptions {
  maxToolResultTokens?: number
  /** Request locale; decides whether the LLM sees Chinese or English tool descriptions. */
  locale?: string
}

export function adaptToolsForAgent(
  tools: ToolDefinition[],
  getContext: () => ServerToolContext,
  options?: AdaptToolsOptions
): AgentTool<any, any>[] {
  const tokenBudget = options?.maxToolResultTokens ?? DEFAULT_MAX_TOOL_RESULT_TOKENS
  const chartSchemaGateState = createChartSchemaGateState()

  const adapters = createSessionAgentToolAdapters(tools, {
    locale: options?.locale,
    createContext(signal) {
      const ctx = getContext()
      return {
        ...ctx,
        dataProvider: new CoreDataProvider(ctx.db),
        abortSignal: signal,
        maxToolResultTokens: tokenBudget,
        segmentText: (texts, locale, options) =>
          batchSegmentWithFrequency(texts, locale as SupportedLocale, options as BatchSegmentOptions),
        desensitizeMessages: (messages: RawMessage[]): RawMessage[] =>
          preprocessMessages(
            messages as PreprocessableMessage[],
            ctx.preprocessConfig as PreprocessConfig | undefined
          ) as RawMessage[],
      }
    },
    preprocess({ rawMessages, extraDetails, truncationStrategy }, ctx) {
      const { chart, charts, ...metadata } = extraDetails
      const preprocessConfig = ctx.preprocessConfig as PreprocessConfig | undefined
      const { text } = applyPreprocessingPipeline({
        rawMessages: rawMessages as PreprocessableMessage[],
        preprocessConfig,
        anonymizeNames: preprocessConfig?.anonymizeNames ?? false,
        ownerPlatformId: ctx.ownerPlatformId,
        locale: ctx.locale,
        maxToolResultTokens: tokenBudget,
        truncationStrategy,
        extraDetails: metadata,
        logger: getServerAiLogger() ?? undefined,
      })
      const chartDetails = { ...(chart ? { chart } : {}), ...(charts ? { charts } : {}) }
      return { text, details: Object.keys(chartDetails).length > 0 ? chartDetails : null }
    },
  })
  return adapters.map((tool) => wrapWithChartSchemaGate(tool, chartSchemaGateState))
}
