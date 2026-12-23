import type { BatchSegmentOptions, SupportedLocale } from '@openchatlab/core'
import type { AgentTool, PreprocessableMessage, PreprocessConfig } from '@openchatlab/node-runtime'
import {
  applyPreprocessingPipeline,
  batchSegmentWithFrequency,
  preprocessMessages,
  createActivateSkillTool as sharedCreateActivateSkillTool,
  createChartSchemaGateState,
  getSkillConfigWithBuiltinChart,
  wrapWithChartSchemaGate,
} from '@openchatlab/node-runtime'
import {
  AGENT_TOOL_REGISTRY,
  RETRIEVE_CHAT_EVIDENCE_TOOL_NAME,
  SEMANTIC_SEARCH_TOOL_NAME,
  createSessionAgentToolAdapters,
  selectSessionToolDefs,
  retrieveChatEvidenceTool,
  semanticSearchCurrentChatTool,
  type RawMessage,
  type ToolExecutionContext,
} from '@openchatlab/tools'
import { t as i18nT } from '../../i18n'
import { aiLogger } from '../logger'
import { getSkillConfig } from '../skills/manager'
import type { ToolContext } from './types'
import { WorkerDataProvider } from './worker-data-provider'

const runtimeManagedTools = new Set([SEMANTIC_SEARCH_TOOL_NAME, RETRIEVE_CHAT_EVIDENCE_TOOL_NAME])
const regularTools = AGENT_TOOL_REGISTRY.filter((tool) => !runtimeManagedTools.has(tool.name))
const coreTools = regularTools.filter((tool) => tool.category !== 'analysis')
const CORE_TOOL_NAMES = new Set(coreTools.map((tool) => tool.name))
const sessionTools = [
  ...coreTools,
  ...regularTools.filter((tool) => tool.category === 'analysis'),
  retrieveChatEvidenceTool,
  semanticSearchCurrentChatTool,
]

function buildExecutionContext(ctx: ToolContext, signal?: AbortSignal): ToolExecutionContext {
  const abortSignal = signal ?? ctx.abortSignal
  return {
    dataProvider: new WorkerDataProvider(ctx.sessionId, abortSignal),
    sessionId: ctx.sessionId,
    locale: ctx.locale,
    timeFilter: ctx.timeFilter,
    abortSignal,
    searchContextBefore: ctx.searchContextBefore,
    searchContextAfter: ctx.searchContextAfter,
    maxMessagesLimit: ctx.maxMessagesLimit,
    maxToolResultTokens: ctx.maxToolResultTokens,
    semanticIndexService: ctx.semanticIndexService,
    preprocessConfig: ctx.preprocessConfig as Record<string, unknown> | undefined,
    ownerPlatformId: ctx.ownerInfo?.platformId,
    segmentText: (texts, locale, options) =>
      batchSegmentWithFrequency(texts, locale as SupportedLocale, options as BatchSegmentOptions),
    translateTemplate: (key: string) => {
      const translated = i18nT(key)
      return translated !== key ? translated : undefined
    },
    desensitizeMessages: (messages: RawMessage[]): RawMessage[] =>
      preprocessMessages(
        messages as PreprocessableMessage[],
        ctx.preprocessConfig as PreprocessConfig | undefined
      ) as RawMessage[],
  }
}

export function getAllTools(
  context: ToolContext,
  allowedTools: string[] | undefined,
  canSemanticSearch: boolean
): AgentTool<any>[] {
  const tools = selectSessionToolDefs({ allowedAnalysisTools: allowedTools ?? [], canSemanticSearch }, sessionTools)
  const state = createChartSchemaGateState()
  const adapters = createSessionAgentToolAdapters(tools, {
    locale: context.locale,
    createContext: (signal) => buildExecutionContext(context, signal),
    preprocess: ({ rawMessages, extraDetails, truncationStrategy }) =>
      applyPreprocessingPipeline({
        rawMessages: rawMessages as PreprocessableMessage[],
        preprocessConfig: context.preprocessConfig,
        locale: context.locale,
        anonymizeNames: context.preprocessConfig?.anonymizeNames ?? false,
        ownerPlatformId: context.ownerInfo?.platformId,
        maxToolResultTokens: context.maxToolResultTokens,
        truncationStrategy,
        extraDetails,
        logger: aiLogger,
      }),
  })
  return adapters.map((tool) => wrapWithChartSchemaGate(tool, state))
}

/**
 * 创建 activate_skill 元工具（AI 自选模式专用）
 * 委托给共享包的 createActivateSkillTool，注入 Electron 端的 getSkillConfig
 */
export function createActivateSkillTool(
  chatType: 'group' | 'private',
  allowedTools?: string[],
  locale: string = 'zh-CN'
): AgentTool<any> {
  return sharedCreateActivateSkillTool({
    chatType,
    allowedTools,
    locale,
    getSkillConfig: (id) =>
      getSkillConfigWithBuiltinChart(id, locale, (skillConfigId) => getSkillConfig(skillConfigId)),
    coreToolNames: CORE_TOOL_NAMES,
  })
}
