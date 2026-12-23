import { normalizeBuiltinToolNames } from '@openchatlab/core'
import { AGENT_TOOL_REGISTRY, CROSS_CHAT_AGENT_TOOL_REGISTRY, SEMANTIC_SEARCH_TOOL_NAME } from './registry'
import { getLocalizedToolMetadata } from './tool-metadata'
import type {
  CrossChatToolExecutionContext,
  JsonSchema,
  ToolDefinition,
  ToolProgress,
  ToolResult,
  ToolExecutionContext,
  RawMessage,
  TruncationStrategy,
} from './types'

interface AgentToolParameters {
  type: 'object'
  properties: Record<string, unknown>
  required: string[]
}

interface AgentToolExecutionResult {
  content: Array<{ type: 'text'; text: string }>
  details: unknown
  isError?: boolean
}

/** 将平台无关的工具输入 schema 转成 Agent SDK 接受的参数结构，并避免共享原对象引用。 */
export function toAgentToolParameters(schema: JsonSchema): AgentToolParameters {
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, { ...value }])),
    required: schema.required ?? [],
  }
}

/** 统一把工具返回的数据、图表和原始消息整理成 CLI/Desktop 共用的 Agent 结果结构。 */
function toAgentToolResult(result: ToolResult): AgentToolExecutionResult {
  const chartDetails = {
    ...(result.chart ? { chart: result.chart } : {}),
    ...(result.charts ? { charts: result.charts } : {}),
  }

  if (result.rawMessages?.length) {
    const data = typeof result.data === 'object' && result.data !== null ? result.data : {}
    const { rawMessages: _ignored, ...details } = data as Record<string, unknown>
    return {
      content: [{ type: 'text', text: result.content }],
      details: { ...details, ...chartDetails, rawMessages: result.rawMessages },
    }
  }

  const details =
    typeof result.data === 'object' && result.data !== null
      ? (result.data as Record<string, unknown>)
      : result.data === undefined
        ? null
        : { value: result.data }

  return {
    content: [{ type: 'text', text: result.content }],
    details: Object.keys(chartDetails).length > 0 ? { ...(details ?? {}), ...chartDetails } : details,
  }
}

/** 执行共享工具并把异常收敛成 Agent 可直接返回给模型的文本结果。 */
export async function executeToolForAgent<TContext>(
  tool: ToolDefinition<TContext>,
  params: unknown,
  context: TContext
): Promise<AgentToolExecutionResult> {
  const toolParams = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>
  try {
    return toAgentToolResult(await tool.handler(toolParams, context))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { content: [{ type: 'text', text: `Error: ${message}` }], details: null, isError: true }
  }
}

interface SessionToolSelection {
  /** null leaves analysis unrestricted, an empty list allows only core tools. */
  allowedAnalysisTools: readonly string[] | null
  chartCoreTools?: readonly string[]
  canSemanticSearch: boolean
}

/** Filter in the input order so each host keeps its existing model request. */
export function selectSessionToolDefs(
  { allowedAnalysisTools, chartCoreTools, canSemanticSearch }: SessionToolSelection,
  definitions: readonly ToolDefinition[] = AGENT_TOOL_REGISTRY
): ToolDefinition[] {
  const allowed = allowedAnalysisTools === null ? null : new Set(normalizeBuiltinToolNames(allowedAnalysisTools))
  return definitions.filter((tool) => {
    if (tool.name === SEMANTIC_SEARCH_TOOL_NAME && !canSemanticSearch) return false
    if (tool.category !== 'analysis') return !chartCoreTools || chartCoreTools.includes(tool.name)
    if (chartCoreTools && (tool.name === 'execute_sql' || !allowed)) return false
    return !allowed || allowed.has(tool.name)
  })
}

interface SessionToolAdapterOptions {
  locale?: string
  createContext: (signal?: AbortSignal) => ToolExecutionContext
  preprocess: (
    input: {
      rawMessages: RawMessage[]
      extraDetails: Record<string, unknown>
      truncationStrategy: TruncationStrategy
    },
    context: ToolExecutionContext
  ) => { text: string; details: unknown }
}

export function createSessionAgentToolAdapters(tools: ToolDefinition[], options: SessionToolAdapterOptions) {
  return tools.map((tool) => {
    const { description, inputSchema } = getLocalizedToolMetadata(tool, options.locale)
    return {
      name: tool.name,
      label: tool.name,
      description,
      parameters: toAgentToolParameters(inputSchema),
      executionMode: tool.executionMode,
      async execute(
        _id: string,
        params: unknown,
        signal?: AbortSignal,
        onUpdate?: (update: { content: []; details: { progress: ToolProgress } }) => void
      ): Promise<AgentToolExecutionResult> {
        const context = options.createContext(signal)
        context.reportProgress = (progress) => onUpdate?.({ content: [], details: { progress } })
        const result = await executeToolForAgent(tool, params, context)
        const details = result.details as Record<string, unknown> | null
        if (!Array.isArray(details?.rawMessages)) return result
        const { rawMessages, ...extraDetails } = details
        const processed = options.preprocess(
          {
            rawMessages,
            extraDetails,
            truncationStrategy: tool.truncationStrategy ?? 'keep_last',
          },
          context
        )
        return { content: [{ type: 'text', text: processed.text }], details: processed.details }
      },
    }
  })
}

/** Desktop 与 CLI Web 共用同一套跨会话工具装配，避免平台 wrapper 漏注册或产生 schema 漂移。 */
export function createCrossChatAgentToolAdapters(
  context: Omit<CrossChatToolExecutionContext, 'abortSignal' | 'reportProgress'>
) {
  const runContext = {
    ...context,
    resolvedEntityRefs: context.resolvedEntityRefs ?? [],
  }
  return CROSS_CHAT_AGENT_TOOL_REGISTRY.map((tool) => {
    const { description, inputSchema } = getLocalizedToolMetadata(tool, context.locale)
    return {
      name: tool.name,
      label: tool.name,
      description,
      parameters: toAgentToolParameters(inputSchema),
      executionMode: tool.executionMode,
      execute: async (
        _toolCallId: string,
        params: unknown,
        signal?: AbortSignal,
        onUpdate?: (update: { content: []; details: { progress: ToolProgress } }) => void
      ) =>
        executeToolForAgent(tool, params, {
          ...runContext,
          abortSignal: signal,
          reportProgress: (progress) => onUpdate?.({ content: [], details: { progress } }),
        }),
    }
  })
}
