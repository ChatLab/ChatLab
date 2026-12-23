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

type TurnPlanResult = { aborted: true } | { aborted: false; systemPrompt: string }

export async function resolveTurnPlan(input: PlannerInput, options: TurnPlanOptions): Promise<TurnPlanResult> {
  const { piModel, apiKey, systemPrompt, abortSignal, onEvent, logger } = options
  if (abortSignal?.aborted) return { aborted: true }

  const routeStartedAt = Date.now()
  const routeDecision = await decideRequestRoute(input, {
    llmRouter: createLlmRouteDecider({ piModel, apiKey, abortSignal }),
  })
  if (abortSignal?.aborted) return { aborted: true }
  logger?.info('Router', 'Shadow route decision', {
    route: routeDecision.route,
    source: routeDecision.source,
    confidence: routeDecision.confidence,
    elapsedMs: Date.now() - routeStartedAt,
    availableToolCount: input.availableTools.length,
    shadowOnly: true,
  })
  onEvent({ type: 'route', routeDecision })
  if (abortSignal?.aborted) return { aborted: true }
  if (routeDecision.route !== 'planned_execution') return { aborted: false, systemPrompt }

  // One model chunk can produce several callbacks, including after a listener cancels.
  const emit = (chunk: AgentStreamChunk) => {
    if (!abortSignal?.aborted) onEvent(chunk)
  }
  const planStartedAt = Date.now()
  const planner = createAnalysisPlanner({
    piModel,
    apiKey,
    onPlanDelta: (delta) => emit({ type: 'plan_delta', planDelta: delta }),
    onThinkingDelta: (delta) => emit({ type: 'think', content: delta, thinkTag: 'thinking' }),
    onThinkingEnd: (durationMs) =>
      emit({ type: 'think', content: '', thinkTag: 'thinking', thinkDurationMs: durationMs }),
    onValidationDelta: (delta) => emit({ type: 'think', content: delta, thinkTag: 'plan_validation' }),
    onValidationEnd: (durationMs) =>
      emit({ type: 'think', content: '', thinkTag: 'plan_validation', thinkDurationMs: durationMs }),
  })
  const plan = await planner(input, abortSignal)
  if (abortSignal?.aborted) return { aborted: true }
  const elapsedMs = Date.now() - planStartedAt
  if (!plan) {
    logger?.warn('Planner', 'Plan generation skipped or failed', { elapsedMs })
    onEvent({ type: 'plan_skipped' })
    return { aborted: false, systemPrompt }
  }

  onEvent({ type: 'plan', plan: createPlanContentBlock(plan) })
  logger?.info('Planner', 'Plan generated', {
    steps: plan.steps.length,
    successCriteria: plan.successCriteria.length,
    elapsedMs,
  })
  return { aborted: false, systemPrompt: `${systemPrompt}\n\n${buildPlanGuidance(plan)}` }
}
