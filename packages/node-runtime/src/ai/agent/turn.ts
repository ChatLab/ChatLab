import type { AiLogger } from '../ai-logger'
import type { AgentStreamChunk } from './event-handler'
import { buildPlanGuidance, createAnalysisPlanner, createPlanContentBlock } from './planner'
import type { PlannerInput } from './planning-types'
import { createLlmRouteDecider, decideRequestRoute } from './router'
import type { AgentCoreOptions } from './types'

interface TurnPlanOptions extends Pick<AgentCoreOptions, 'piModel' | 'apiKey' | 'systemPrompt' | 'abortSignal'> {
  onEvent: (event: AgentStreamChunk) => void
  logger?: Pick<AiLogger, 'info' | 'warn'>
}

export async function resolveTurnPlan(input: PlannerInput, options: TurnPlanOptions): Promise<string> {
  const { piModel, apiKey, systemPrompt, abortSignal, onEvent, logger } = options
  const routeStartedAt = Date.now()
  const routeDecision = await decideRequestRoute(input, {
    llmRouter: createLlmRouteDecider({ piModel, apiKey, abortSignal }),
  })
  logger?.info('Router', 'Shadow route decision', {
    route: routeDecision.route,
    source: routeDecision.source,
    confidence: routeDecision.confidence,
    elapsedMs: Date.now() - routeStartedAt,
    availableToolCount: input.availableTools.length,
    shadowOnly: true,
  })
  onEvent({ type: 'route', routeDecision })
  if (routeDecision.route !== 'planned_execution') return systemPrompt

  const planStartedAt = Date.now()
  const planner = createAnalysisPlanner({
    piModel,
    apiKey,
    onPlanDelta: (delta) => onEvent({ type: 'plan_delta', planDelta: delta }),
    onThinkingDelta: (delta) => onEvent({ type: 'think', content: delta, thinkTag: 'thinking' }),
    onThinkingEnd: (durationMs) =>
      onEvent({ type: 'think', content: '', thinkTag: 'thinking', thinkDurationMs: durationMs }),
    onValidationDelta: (delta) => onEvent({ type: 'think', content: delta, thinkTag: 'plan_validation' }),
    onValidationEnd: (durationMs) =>
      onEvent({ type: 'think', content: '', thinkTag: 'plan_validation', thinkDurationMs: durationMs }),
  })
  const plan = await planner(input, abortSignal)
  const elapsedMs = Date.now() - planStartedAt
  if (!plan) {
    logger?.warn('Planner', 'Plan generation skipped or failed', { elapsedMs })
    onEvent({ type: 'plan_skipped' })
    return systemPrompt
  }

  onEvent({ type: 'plan', plan: createPlanContentBlock(plan) })
  logger?.info('Planner', 'Plan generated', {
    steps: plan.steps.length,
    successCriteria: plan.successCriteria.length,
    elapsedMs,
  })
  return `${systemPrompt}\n\n${buildPlanGuidance(plan)}`
}
