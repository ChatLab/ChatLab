import type { Message } from '@earendil-works/pi-ai'
import type { streamSimple } from '../pi-runtime'
import { formatAIError } from '../error-formatter'
import { runAgentCore } from './core'
import type { AiLogger } from '../ai-logger'
import type { AgentEventHandler, AgentStreamChunk } from './event-handler'
import { buildPlanGuidance, createAnalysisPlanner, createPlanContentBlock } from './planner'
import type { PlannerInput } from './planning-types'
import { createLlmRouteDecider, decideRequestRoute } from './router'
import type { AgentCoreOptions, AgentCoreResult } from './types'

interface TurnPlanOptions extends Pick<AgentCoreOptions, 'piModel' | 'apiKey' | 'systemPrompt' | 'abortSignal'> {
  onEvent: (event: AgentStreamChunk) => void
  logger?: Pick<AiLogger, 'info' | 'warn'>
}

type TurnPlanResult = { aborted: true } | { aborted: false; systemPrompt: string }

async function resolveTurnPlan(input: PlannerInput, options: TurnPlanOptions): Promise<TurnPlanResult> {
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

export interface AgentCompletionInfo {
  stopReason: AgentCoreResult['stopReason']
  provider?: string
  model?: string
  api?: string
}

export interface TurnDiagnostics {
  streamFn: typeof streamSimple
  onConvertToLlm?: AgentCoreOptions['onConvertToLlm']
  statusBeforeError: boolean
  formatError: (error: unknown, completion?: AgentCompletionInfo) => { error: unknown; isFinished?: boolean }
}

interface TurnEvents {
  diagnostics?: TurnDiagnostics
  handler: AgentEventHandler
  onEvent: TurnPlanOptions['onEvent']
}

interface AgentTurnOptions extends TurnPlanOptions, TurnEvents {
  input: PlannerInput
  tools: AgentCoreOptions['tools']
  thinkingLevel?: AgentCoreOptions['thinkingLevel']
  providerSessionId: string
  steerMessage: string
  logger?: Pick<AiLogger, 'info' | 'warn' | 'error'>
  getCoreContext: () => Pick<AgentCoreOptions, 'history' | 'onDebugContext'>
}

type TurnOutcome =
  | { kind: 'aborted' }
  | { kind: 'returned'; result: AgentCoreResult }
  | { kind: 'exception'; error: unknown }

export function finishTurn(
  { handler, onEvent, diagnostics }: TurnEvents,
  outcome: TurnOutcome,
  messages: Message[] = []
): void {
  const result = outcome.kind === 'returned' ? outcome.result : undefined
  if (outcome.kind === 'aborted') {
    handler.emitStatus('aborted', messages, { force: true })
  } else if (outcome.kind === 'exception' || result?.error) {
    const error = outcome.kind === 'exception' ? outcome.error : outcome.result.error
    let chunk: AgentStreamChunk
    if (diagnostics) {
      const last = result?.finalMessages.findLast((message) => message.role === 'assistant')
      const completion = result
        ? { stopReason: result.stopReason, provider: last?.provider, model: last?.model, api: last?.api }
        : undefined
      chunk = { type: 'error', ...diagnostics.formatError(error, completion) }
    } else {
      chunk = {
        type: 'error',
        error: {
          name: result?.stopReason === 'length' ? 'OutputLimitError' : 'AgentError',
          message: formatAIError(error),
        },
      }
    }
    const statusFirst = outcome.kind === 'exception' || diagnostics?.statusBeforeError
    if (!statusFirst) onEvent(chunk)
    handler.emitStatus('error', messages, { force: true })
    if (statusFirst) onEvent(chunk)
  } else {
    handler.emitStatus('completed', messages, { force: true })
  }
  onEvent({ type: 'done', isFinished: true, usage: result?.usage ?? handler.cloneUsage() })
}

export async function runAgentTurn(options: AgentTurnOptions): Promise<void> {
  const {
    input,
    handler,
    piModel,
    apiKey,
    abortSignal,
    logger,
    tools,
    providerSessionId,
    thinkingLevel,
    steerMessage,
  } = options
  const { userMessage, locale } = input
  let messages: Message[] = []
  let outcome: TurnOutcome
  handler.emitStatus('preparing', messages, { pendingUserMessage: userMessage, force: true })
  try {
    const turn = await resolveTurnPlan(input, options)
    if (turn.aborted || abortSignal?.aborted) {
      outcome = { kind: 'aborted' }
    } else {
      const result = await runAgentCore({
        piModel,
        apiKey,
        systemPrompt: turn.systemPrompt,
        tools,
        userMessage,
        abortSignal,
        providerSessionId,
        locale,
        logger,
        steerMessage,
        thinkingLevel,
        streamFn: options.diagnostics?.streamFn,
        ...options.getCoreContext(),
        onConvertToLlm: (filtered) => {
          messages = filtered
          options.diagnostics?.onConvertToLlm?.(filtered)
        },
        onEvent: (event) => handler.handleCoreEvent(event, messages),
      })
      outcome = abortSignal?.aborted ? { kind: 'aborted' } : { kind: 'returned', result }
    }
  } catch (error) {
    if (abortSignal?.aborted) {
      outcome = { kind: 'aborted' }
    } else {
      logger?.error('Agent', 'Agent execution failed', error)
      outcome = { kind: 'exception', error }
    }
  }
  finishTurn(options, outcome, messages)
}
