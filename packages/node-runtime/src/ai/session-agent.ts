import type { ChartAutoMode } from '@openchatlab/shared-types'
import { getChartPlannerCapabilityForMessage, shouldUseChartCapabilityForMessage } from './chart-runtime'
import { AgentEventHandler, type EventHandlerContext } from './agent/event-handler'
import { buildSystemPrompt, type BuildSystemPromptOptions } from './agent/prompt-builder'
import { compressTurnHistory, readTurnHistory, type TurnHistoryOptions } from './agent/turn-context'
import { finishTurn, runAgentTurn } from './agent/turn'
import type { AgentCoreOptions } from './agent/types'
import { initTokenizer } from './tokenizer'

export interface RunSessionAgentOptions extends TurnHistoryOptions, BuildSystemPromptOptions {
  userMessage: string
  tools: AgentCoreOptions['tools']
  thinkingLevel?: AgentCoreOptions['thinkingLevel']
  chartAutoMode?: ChartAutoMode
  isExplicitChartSkill?: boolean
  eventHandlerContext?: EventHandlerContext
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
  const systemPrompt = buildSystemPrompt(options)
  const handler = new AgentEventHandler({ onChunk: onEvent, context: options.eventHandlerContext ?? {}, systemPrompt })
  await compressTurnHistory(options, systemPrompt, () => handler.emitStatus('compressing', []))
  if (abortSignal?.aborted) return finishTurn({ handler, onEvent }, { kind: 'aborted' })

  const history = readTurnHistory(options, 'session')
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
      skillSummary: skillCtx?.skillDef?.name ?? (skillCtx?.skillMenu ? 'auto_skill_menu' : undefined),
    },
    getCoreContext: () => ({ history, onDebugContext: aiChatManager.getDebugContextHandler(aiChatId) }),
  })
}
