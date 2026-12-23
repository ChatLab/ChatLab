import type { AssistantConfig, ChartAutoMode } from '@openchatlab/shared-types'
import type { SkillManagerCore } from './skill-manager-core'
import { createActivateSkillTool, type ActivateSkillTool } from './activate-skill-tool'
import { createDataSnapshotFromOverview, type ChatOverviewForSnapshot } from './agent/data-snapshot'
import { buildSemanticSearchGuidance } from './agent/semantic-search-guidance'
import {
  getChartPlannerCapabilityForMessage,
  shouldUseChartCapabilityForMessage,
  buildSkillMenuWithBuiltinChart,
  getSkillConfigWithBuiltinChart,
  getAllowedBuiltinToolsForChartAutoSkill,
  getChartCapabilitySkill,
  resolveChartRuntimeForRequest,
} from './chart-runtime'
import { AgentEventHandler, type EventHandlerContext } from './agent/event-handler'
import { buildSystemPrompt, type BuildSystemPromptOptions, type SkillContext } from './agent/prompt-builder'
import { compressTurnHistory, readTurnHistory, type TurnHistoryOptions } from './agent/turn-context'
import { finishTurn, runAgentTurn, type TurnDiagnostics } from './agent/turn'
import type { AgentCoreOptions } from './agent/types'
import { initTokenizer } from './tokenizer'

interface SessionRequest {
  userMessage: string
  chatType?: 'group' | 'private'
  assistantId?: string
  skillId?: string | null
  enableAutoSkill?: boolean
  chartAutoMode?: ChartAutoMode
  locale?: string
}

export function resolveSessionToolAccess(
  request: SessionRequest,
  getAssistant: (id: string) => AssistantConfig | null,
  defaults: { assistantId?: string; autoSkillTools?: string[] } = {}
) {
  const { userMessage, skillId, locale, enableAutoSkill, chartAutoMode = 'suggest' } = request
  let assistantId = request.assistantId || defaults.assistantId
  let assistant = assistantId ? getAssistant(assistantId) : null
  if (!assistant && defaults.assistantId && assistantId !== defaults.assistantId) {
    assistantId = defaults.assistantId
    assistant = getAssistant(assistantId)
  }
  const assistantAllowedTools = assistant?.allowedBuiltinTools
  const chart = resolveChartRuntimeForRequest({
    skillId,
    userMessage,
    locale,
    assistantAllowedTools,
    enableAutoDetection: enableAutoSkill === true,
    chartAutoMode,
  })
  const auto = !skillId && enableAutoSkill
  let allowedTools = assistantAllowedTools
  if (chart.isChartCapability) {
    allowedTools = chart.allowedBuiltinTools
  } else if (auto) {
    if (chartAutoMode !== 'explicit') allowedTools = getAllowedBuiltinToolsForChartAutoSkill(assistantAllowedTools)
    allowedTools ??= defaults.autoSkillTools
  }
  return {
    assistantId,
    assistantName: assistant?.name ?? (auto || chart.isChartCapability ? assistantId : undefined),
    assistantSystemPrompt: assistant?.systemPrompt,
    allowedTools,
    chartAutoMode,
    chartSkill: chart.isChartCapability ? (chart.skillDef ?? getChartCapabilitySkill(locale)) : undefined,
  }
}

export function resolveSessionSkill(
  request: SessionRequest,
  access: ReturnType<typeof resolveSessionToolAccess>,
  skills: Pick<SkillManagerCore, 'getSkillConfig' | 'getSkillMenu'>,
  menu: { allowedTools: string[]; coreToolNames: Set<string>; includeBuiltinChart: boolean }
): { skillCtx?: SkillContext; activateSkillTool?: ActivateSkillTool } {
  const { skillId, enableAutoSkill, chatType = 'group', locale } = request
  if (access.chartSkill) return { skillCtx: { skillDef: access.chartSkill } }
  if (skillId) {
    const skillDef = skills.getSkillConfig(skillId)
    return skillDef ? { skillCtx: { skillDef } } : {}
  }
  if (!enableAutoSkill) return {}

  // The menu is based on configured tools on Desktop and assembled tool names in CLI.
  const { allowedTools, coreToolNames, includeBuiltinChart } = menu
  const baseMenu = skills.getSkillMenu(chatType, allowedTools)
  const skillMenu =
    access.chartAutoMode === 'aggressive' ? buildSkillMenuWithBuiltinChart(baseMenu, locale, allowedTools) : baseMenu
  if (!skillMenu) return {}
  const readSkill = (id: string) => skills.getSkillConfig(id)
  return {
    skillCtx: { skillMenu },
    activateSkillTool: createActivateSkillTool({
      chatType,
      locale,
      allowedTools,
      coreToolNames,
      getSkillConfig: includeBuiltinChart ? (id) => getSkillConfigWithBuiltinChart(id, locale, readSkill) : readSkill,
    }),
  }
}

export async function loadSessionSnapshot(
  getOverview: (limit: number) => ChatOverviewForSnapshot | null | Promise<ChatOverviewForSnapshot | null>,
  logger?: TurnHistoryOptions['logger']
) {
  try {
    return createDataSnapshotFromOverview(await getOverview(10))
  } catch (error) {
    logger?.warn('Agent', 'Failed to load session data snapshot', error)
    return undefined
  }
}

export interface RunSessionAgentOptions extends TurnHistoryOptions, BuildSystemPromptOptions {
  userMessage: string
  tools: AgentCoreOptions['tools']
  thinkingLevel?: AgentCoreOptions['thinkingLevel']
  chartAutoMode?: ChartAutoMode
  isExplicitChartSkill?: boolean
  eventHandlerContext?: EventHandlerContext
  canSemanticSearch?: boolean
  assistantSummary?: string
  diagnostics?: TurnDiagnostics
  /** An entry point that already compressed with the assistant prompt reads history after planning. */
  historyMode?: 'read-after-planning' | 'compress-and-read'
}

export async function runSessionAgent(options: RunSessionAgentOptions): Promise<void> {
  const {
    userMessage,
    aiChatId,
    aiChatManager,
    piModel,
    apiKey,
    chatType = 'group',
    locale = 'zh-CN',
    t,
    dataSnapshot,
    skillCtx,
    tools,
    chartAutoMode = 'suggest',
    abortSignal,
    onEvent,
    logger,
    thinkingLevel,
  } = options
  await initTokenizer()
  const assistantSystemPrompt = options.canSemanticSearch
    ? [options.assistantSystemPrompt, buildSemanticSearchGuidance(options.locale)].filter(Boolean).join('\n\n')
    : options.assistantSystemPrompt
  const systemPrompt = buildSystemPrompt({
    t,
    chatType,
    locale,
    ownerInfo: options.ownerInfo,
    mentionedMembers: options.mentionedMembers,
    dataSnapshot,
    skillCtx,
    assistantSystemPrompt,
  })
  const handler = new AgentEventHandler({ onChunk: onEvent, context: options.eventHandlerContext ?? {}, systemPrompt })
  const deferredHistory = options.historyMode === 'read-after-planning'
  if (!deferredHistory) await compressTurnHistory(options, systemPrompt, () => handler.emitStatus('compressing', []))
  if (abortSignal?.aborted) return finishTurn({ handler, onEvent }, { kind: 'aborted' })

  const history = deferredHistory ? undefined : readTurnHistory(options, 'session')
  const effectiveTools =
    chartAutoMode === 'explicit' && !options.isExplicitChartSkill && !shouldUseChartCapabilityForMessage(userMessage)
      ? tools.filter((tool) => tool.name !== 'render_chart')
      : tools
  const availableTools = effectiveTools.map((tool) => tool.name)
  const chart = getChartPlannerCapabilityForMessage({ userMessage, locale, availableTools, chartAutoMode })

  await runAgentTurn({
    piModel,
    apiKey,
    abortSignal,
    onEvent,
    handler,
    logger,
    systemPrompt,
    providerSessionId: aiChatId,
    diagnostics: options.diagnostics,
    tools: effectiveTools,
    thinkingLevel,
    steerMessage: t('ai.agent.answerWithoutTools', { lng: locale }),
    input: {
      userMessage,
      chatType,
      locale,
      dataSnapshot,
      availableTools,
      availableCapabilities: chart ? [chart] : [],
      assistantSummary: options.assistantSummary,
      skillSummary: skillCtx?.skillDef?.name ?? (skillCtx?.skillMenu ? 'auto_skill_menu' : undefined),
    },
    getCoreContext: () => ({
      history: history ?? readTurnHistory(options, 'session'),
      onDebugContext: aiChatManager.getDebugContextHandler(aiChatId),
    }),
  })
}
