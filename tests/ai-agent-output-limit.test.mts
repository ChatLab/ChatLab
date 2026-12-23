import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as nodeRuntime from '../packages/node-runtime/src/index'
import { createCliRunAgentStream } from '../apps/cli/src/ai/agent-stream-runner'
import { runChatTurn } from '../apps/cli/src/ai/chat-command'
import { AIChatManager } from '../packages/node-runtime/src/ai/chats'
import { runCrossChatAgent } from '../packages/node-runtime/src/ai/cross-chat-agent'
import type { AgentStreamChunk } from '../packages/node-runtime/src/ai/agent/event-handler'
import { buildPiModel } from '../packages/node-runtime/src/ai/llm-builder'
import { createAiTranslate } from '../packages/node-runtime/src/ai/i18n'
import type { LLMConfigStore } from '../packages/node-runtime/src/ai/llm-config-store'

// Exercise the real Pi SSE parser and all Node entry points, without a real provider or user data.
test('agent planning, request history and output limits', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'chatlab-agent-output-limit-'))
  const manager = new AIChatManager(dir, { nativeBinding: process.env.CHATLAB_TEST_SQLITE_NATIVE_BINDING })
  const config = {
    provider: 'deepseek' as const,
    model: 'deepseek-v4-flash',
    baseUrl: 'https://provider.invalid/v1',
    apiKey: 'test-placeholder',
  }
  try {
    // Desktop sources load as CommonJS in tsx; keep the shared ESM runtime unchanged.
    await t.mock.module('../packages/node-runtime/src/index', { namedExports: nodeRuntime })
    // Isolate Desktop host services while keeping its Agent and stream runner real.
    await t.mock.module('../apps/desktop/main/ai/chats', {
      namedExports: {
        getManager: () => manager,
      },
    })
    await t.mock.module('../apps/desktop/main/ai/llm', {
      namedExports: {
        buildPiModel: (input: typeof config) => {
          const model = buildPiModel(input)
          return input.model === 'small-window' ? { ...model, contextWindow: 1000 } : model
        },
        getProviderInfo: () => null,
      },
    })
    await t.mock.module('../apps/desktop/main/ai/logger', {
      namedExports: {
        aiLogger: {
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
          debug: () => undefined,
        },
        isDebugMode: () => false,
      },
    })
    await t.mock.module('../apps/desktop/main/i18n', { namedExports: { t: createAiTranslate('en-US') } })
    await t.mock.module('../apps/desktop/main/ai/assistant/manager', {
      namedExports: { getAssistantConfig: () => null },
    })
    await t.mock.module('../apps/desktop/main/ai/skills/manager', {
      namedExports: { getSkillConfig: () => null, getSkillMenu: () => '' },
    })
    const getChatOverview = t.mock.fn(async () => null)
    await t.mock.module('../apps/desktop/main/worker/workerManager', {
      namedExports: { getChatOverview },
    })
    const { createElectronRunAgentStream } = await import('../apps/desktop/main/ai/agent-stream-runner')
    const llmConfigStore = { getDefaultAssistantConfig: () => config } as LLMConfigStore
    const crossChat = {
      analysisService: {} as nodeRuntime.CrossChatAnalysisService,
      memoryService: { list: () => [] } as unknown as nodeRuntime.AIMemoryService,
      sessionAdapter: {} as nodeRuntime.SessionRuntimeAdapter,
    }
    const runDesktopAgent = createElectronRunAgentStream(llmConfigStore, undefined, crossChat)
    const runCliAgent = createCliRunAgentStream(
      { pathProvider: { getAiDataDir: () => dir }, open: () => ({}) } as unknown as nodeRuntime.DatabaseManager,
      manager,
      {
        llmConfigStore,
        memoryService: crossChat.memoryService,
        sessionAdapter: crossChat.sessionAdapter,
        crossChatAnalysisService: crossChat.analysisService,
      }
    )

    await t.test('Desktop stops before reading session data after compression cancellation', async (t) => {
      const controller = new AbortController()
      const chat = manager.createAIChat('session-1', 'Stop compression', 'general_en')
      for (let i = 0; i < 6; i++) {
        const message = manager.addMessage(chat.id, i % 2 ? 'assistant' : 'user', 'history '.repeat(200))
        manager.executeAiSQL(`UPDATE ai_message SET timestamp = ${1700000000 + i} WHERE id = '${message.id}'`)
      }
      const activeMessage = manager.getAIChat(chat.id)?.activeMessageId
      const canSearch = t.mock.fn(async () => false)
      const run = createElectronRunAgentStream(
        { getDefaultAssistantConfig: () => ({ ...config, model: 'small-window' }) } as LLMConfigStore,
        { canSearch } as unknown as nodeRuntime.SemanticIndexRuntime
      )
      t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }))
      await run(
        { aiChatId: chat.id, sessionId: 'session-1', userMessage: 'Continue' },
        (event) => {
          if (event.status?.phase === 'compressing') controller.abort()
        },
        controller.signal
      )
      assert.ok(controller.signal.aborted)
      assert.equal(manager.getLatestSummary(chat.id), null)
      assert.equal(manager.getAIChat(chat.id)?.activeMessageId, activeMessage)
      assert.equal(canSearch.mock.callCount(), 0)
      assert.equal(getChatOverview.mock.callCount(), 0)
    })

    await t.test(
      'global analysis must not answer from an empty history when reading the conversation fails',
      async (t) => {
        const chat = manager.createGlobalAIChat('History failure', 'general_en')
        t.mock.method(manager, 'getHistoryForAgent', () => {
          throw new Error('history unavailable')
        })
        const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }))
        await assert.rejects(
          runCliAgent(
            { aiChatId: chat.id, chatKind: 'global', historyLeafMessageId: null, userMessage: 'Continue' },
            () => undefined,
            new AbortController().signal
          ),
          /history unavailable/
        )
        assert.equal(fetch.mock.callCount(), 0)
      }
    )

    for (const [platform, run] of Object.entries({ Desktop: runDesktopAgent, 'CLI Web': runCliAgent })) {
      for (const chatKind of ['session', 'global'] as const) {
        const global = chatKind === 'global'
        const chat = global
          ? manager.createGlobalAIChat('Plan', 'general_cn')
          : manager.createAIChat('session-1', 'Plan', 'general_cn')
        const params = {
          aiChatId: chat.id,
          chatKind,
          sessionId: global ? undefined : 'session-1',
          entityRefs: global
            ? [{ type: 'contact' as const, contactKey: 'planning-contact', displayName: 'A' }]
            : undefined,
          userMessage: '分析过去一年群里话题的变化趋势，按季度总结主要变化，并举出证据。',
          historyLeafMessageId: null,
        }
        const plan = {
          title: 'Quarterly evidence',
          intent: 'trend',
          steps: [
            {
              goal: 'Compare quarters',
              suggestedTools: ['search_messages', 'get_cross_chat_overview'],
              evidenceNeeded: 'Quotes',
            },
          ],
          successCriteria: ['Cover the year'],
        }
        const planningReply = (valid: boolean) =>
          `<draft>Check dates</draft><plan>Compare quarters</plan><json>${JSON.stringify(valid ? plan : { title: plan.title })}</json>`
        const response = (content: string) => {
          const chunk = { choices: [{ index: 0, delta: { content }, finish_reason: 'stop' }] }
          return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        }
        if (!global) {
          await t.test(`${platform} continues the active branch at the original history read point`, async (t) => {
            manager.addMessagePair(chat.id, { content: 'Original question' }, { content: 'Original reply' })
            const requests: string[] = []
            t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
              const { messages } = await new Request(input, init).json()
              requests.push(JSON.stringify(messages))
              if (requests.length === 1) {
                manager.addMessagePair(chat.id, { content: 'Concurrent question' }, { content: 'Concurrent reply' })
                return response(planningReply(true))
              }
              return response('Done')
            })
            await run({ ...params, historyLeafMessageId: undefined }, () => undefined, new AbortController().signal)
            assert.match(requests[1], /Original reply/)
            assert.equal(requests[1].includes('Concurrent reply'), platform === 'Desktop')
          })
        }
        for (const stopAt of ['route', 'plan_delta'] as const) {
          await t.test(`${platform} ${chatKind} stops planning on ${stopAt}`, async (t) => {
            const controller = new AbortController()
            const afterStop: string[] = []
            const fetch = t.mock.method(globalThis, 'fetch', async () => response(planningReply(true)))
            await run(
              params,
              (event) => {
                if (controller.signal.aborted) afterStop.push(event.status?.phase ?? event.type)
                if (event.type === stopAt) controller.abort()
              },
              controller.signal
            )
            assert.ok(controller.signal.aborted)
            assert.deepEqual(afterStop, platform === 'Desktop' && !global ? [] : ['aborted', 'done'])
            assert.equal(fetch.mock.callCount(), stopAt === 'route' ? 0 : 1)
          })
        }
        for (const valid of [true, false]) {
          await t.test(
            `${platform} ${chatKind} ${valid ? 'uses the visible plan for the answer' : 'answers without invalid guidance'}`,
            async (t) => {
              const requests: string[] = []
              const events: AgentStreamChunk[] = []
              t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
                const { messages } = await new Request(input, init).json()
                requests.push(JSON.stringify(messages))
                return response(requests.length === 1 ? planningReply(valid) : 'Done')
              })
              await run(params, (event) => events.push(event), new AbortController().signal)
              assert.equal(requests.length, 2)
              for (const request of requests) assert.equal(request.includes('planning-contact'), global)
              assert.deepEqual(
                events
                  .filter((e) => ['route', 'plan', 'plan_skipped', 'content', 'done'].includes(e.type))
                  .map((e) => e.type),
                ['route', valid ? 'plan' : 'plan_skipped', 'content', 'done']
              )
              assert.equal(
                events
                  .filter((e) => e.type === 'plan_delta')
                  .map((e) => e.planDelta)
                  .join(''),
                'Compare quarters'
              )
              assert.equal(requests[1].split(plan.title).length - 1, valid ? 1 : 0)
              if (valid) {
                const suggested = events.find((e) => e.type === 'plan')?.plan?.plan.steps[0].suggestedTools
                assert.deepEqual(suggested, [global ? 'get_cross_chat_overview' : 'search_messages'])
              }
            }
          )
        }
      }

      await t.test(`${platform} distinguishes an edited first question from a continuation or a branch`, async (t) => {
        const chat = manager.createAIChat('session-1', 'Edit', 'general_en')
        manager.addMessage(chat.id, 'user', 'Original question')
        const parent = manager.addMessage(chat.id, 'assistant', 'Original reply')
        const userMessage = 'Explain what a chat assistant is. Do not query any data.'
        type Message = { role: string; content: string | { text: string }[] }
        const requests: string[][] = []
        t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
          const { messages }: { messages: Message[] } = await new Request(input, init).json()
          requests.push(
            messages
              .filter((m) => m.role !== 'system')
              .map(({ content }) => (typeof content === 'string' ? content : content.map((part) => part.text).join('')))
          )
          const chunk = { choices: [{ index: 0, delta: { content: 'Done' }, finish_reason: 'stop' }] }
          return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        })
        for (const historyLeafMessageId of [null, undefined, parent.id]) {
          if (historyLeafMessageId === parent.id) {
            manager.addMessage(chat.id, 'user', 'Later branch')
            manager.addMessage(chat.id, 'assistant', 'Later reply')
          }
          await run(
            {
              sessionId: 'session-1',
              aiChatId: chat.id,
              userMessage,
              locale: 'en-US',
              chatType: 'private',
              historyLeafMessageId,
            },
            () => undefined,
            new AbortController().signal
          )
        }
        assert.deepEqual(requests, [
          [userMessage],
          ['Original question', 'Original reply', userMessage],
          ['Original question', 'Original reply', userMessage],
        ])
      })
    }

    await t.test(
      'CLI Web reloads manual skills and only offers automatic activation without a selection',
      async (t) => {
        const chat = manager.createAIChat('session-1', 'Skills', 'general_en')
        const skills = join(dir, 'skills')
        mkdirSync(skills, { recursive: true })
        const requests: Array<{ messages: string; tools: string[] }> = []
        t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
          const { messages, tools } = await new Request(input, init).json()
          requests.push({
            messages: JSON.stringify(messages),
            tools: tools.map((tool: { function: { name: string } }) => tool.function.name),
          })
          const chunk = { choices: [{ index: 0, delta: { content: 'Done' }, finish_reason: 'stop' }] }
          return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
            headers: { 'Content-Type': 'text/event-stream' },
          })
        })
        const ask = (skillId?: string) =>
          runCliAgent(
            {
              aiChatId: chat.id,
              sessionId: 'session-1',
              userMessage: 'Explain what a chat assistant is. Do not query any data.',
              locale: 'en-US',
              enableAutoSkill: true,
              skillId,
            },
            () => undefined,
            new AbortController().signal
          )
        for (const version of ['first', 'second']) {
          writeFileSync(
            join(skills, 'manual_check.md'),
            `---
id: manual_check
name: Manual check
description: Check a conversation
chatScope: group
tools:
  - search_messages
---
Use the ${version} workflow.`
          )
          await ask('manual_check')
          const request = requests.at(-1)!
          assert.ok(request.messages.includes(`Use the ${version} workflow.`))
          assert.ok(!request.tools.includes('activate_skill'))
        }
        await ask()
        assert.ok(requests.at(-1)!.tools.includes('activate_skill'))
        assert.match(requests.at(-1)!.messages, /manual_check/)
        assert.doesNotMatch(requests.at(-1)!.messages, /Use the second workflow/)
      }
    )

    await t.test('Desktop exposes provider diagnostics once for failed requests', async (t) => {
      const chat = manager.createAIChat('session-1', 'Diagnostic', 'general_en')
      const userMessage = 'Explain what a chat assistant is. Do not query any data.'
      t.mock.method(globalThis, 'fetch', async () =>
        Response.json({ error: { message: 'Provider rejected input' } }, { status: 400 })
      )
      const events: AgentStreamChunk[] = []
      await runDesktopAgent(
        { sessionId: 'session-1', aiChatId: chat.id, userMessage, locale: 'en-US' },
        (event) => events.push(event),
        new AbortController().signal
      )
      const errors = events.filter((e) => e.type === 'error')
      assert.equal(errors.length, 1)
      assert.equal(errors[0].isFinished, true)
      const details = errors[0].error as { url: string; requestBody: string; friendlyMessage: string }
      assert.match(details.url, /\/chat\/completions$/)
      assert.ok(details.requestBody.includes(userMessage))
      assert.ok(details.friendlyMessage)
      assert.deepEqual(
        events.slice(-3).map((e) => e.type),
        ['status', 'error', 'done']
      )
      assert.equal(events.filter((e) => e.type === 'done').length, 1)
    })

    for (const kind of ['session', 'global', 'desktop session', 'CLI command'] as const) {
      for (const scenario of [
        { name: 'thinking only', text: '', finishReason: 'length' },
        { name: 'partial answer', text: 'The conclusion is', finishReason: 'length' },
        { name: 'complete answer', text: 'The conclusion is complete.', finishReason: 'stop' },
      ]) {
        await t.test(`${kind}: ${scenario.name}`, async (t) => {
          t.mock.method(globalThis, 'fetch', async () => {
            const chunks = [
              { delta: { role: 'assistant', reasoning_content: 'Checking the evidence.' }, finish_reason: null },
              { delta: { content: scenario.text }, finish_reason: null },
              { delta: {}, finish_reason: scenario.finishReason },
            ].map((choice) => ({
              id: 'test-completion',
              object: 'chat.completion.chunk',
              created: 1,
              model: config.model,
              choices: [{ index: 0, ...choice }],
              ...(choice.finish_reason
                ? {
                    usage: {
                      prompt_tokens: 100,
                      completion_tokens: 25,
                      total_tokens: 125,
                      prompt_tokens_details: { cached_tokens: 20 },
                    },
                  }
                : {}),
            }))
            return new Response(
              chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n',
              {
                headers: { 'Content-Type': 'text/event-stream' },
              }
            )
          })
          const chat =
            kind === 'global'
              ? manager.createGlobalAIChat('Output limit', 'general_en')
              : manager.createAIChat('session-1', 'Output limit', 'general_en')
          const events: AgentStreamChunk[] = []
          const common = {
            userMessage: 'Explain what a chat assistant is. Do not query any data.',
            aiChatId: chat.id,
            historyLeafMessageId: null,
            locale: 'en-US',
            aiChatManager: manager,
            onEvent: (event: AgentStreamChunk) => events.push(event),
          }
          if (kind === 'CLI command') {
            await runChatTurn(
              { aiChatId: chat.id, question: common.userMessage, json: true, locale: common.locale },
              {
                dbManager: { open: () => ({}) } as never,
                pathProvider: {} as never,
                aiChatManager: manager,
                createRunAgentStream: () => async (params, onEvent, signal) => {
                  await runCliAgent(
                    params,
                    (event) => {
                      common.onEvent(event)
                      onEvent(event)
                    },
                    signal
                  )
                },
              }
            )
          } else if (kind === 'global') {
            await runCrossChatAgent({
              ...common,
              piModel: buildPiModel(config),
              apiKey: config.apiKey,
              tools: [],
              memoryService: { list: () => [] },
            })
          } else if (kind === 'desktop session') {
            await runDesktopAgent(
              { ...common, sessionId: 'session-1', chatType: 'private' },
              common.onEvent,
              new AbortController().signal
            )
          } else {
            await runCliAgent(
              { ...common, sessionId: 'session-1', chatType: 'private' },
              common.onEvent,
              new AbortController().signal
            )
          }

          assert.equal(
            events
              .filter((event) => event.type === 'content')
              .map((event) => event.content)
              .join(''),
            scenario.text
          )
          assert.ok(events.some((event) => event.type === 'think' && event.content === 'Checking the evidence.'))
          const errors = events.filter((event) => event.type === 'error')
          const truncated = scenario.finishReason === 'length'
          assert.equal(errors.length, truncated ? 1 : 0)
          if (truncated) {
            assert.match((errors[0].error as { message: string }).message, /output limit/i)
            assert.equal((errors[0].error as { name: string }).name, 'OutputLimitError')
            assert.equal((errors[0].error as { requestBody?: string }).requestBody, undefined)
            assert.deepEqual(
              events.slice(-3).map((e) => e.type),
              kind === 'desktop session' ? ['status', 'error', 'done'] : ['error', 'status', 'done']
            )
          }
          assert.deepEqual(
            events
              .filter((event) => event.type === 'status')
              .map((event) => event.status?.phase)
              .filter((phase) => phase === 'completed' || phase === 'error' || phase === 'aborted'),
            [truncated ? 'error' : 'completed']
          )
          assert.equal(events.filter((event) => event.type === 'done').length, 1)
          assert.equal(events.at(-1)?.type, 'done')
          const doneUsage = events.at(-1)?.usage
          const expectedUsage = {
            promptTokens: 80,
            completionTokens: 25,
            totalTokens: 125,
            cacheReadTokens: 20,
            cacheWriteTokens: 0,
          }
          assert.deepEqual(doneUsage, expectedUsage)
          const reply =
            kind === 'CLI command'
              ? manager.getMessages(chat.id).at(-1)!
              : manager.addMessage(chat.id, 'assistant', scenario.text)
          const snapshot = manager.executeAiSQL(`SELECT debug_context FROM ai_message WHERE id = '${reply.id}'`)
          assert.deepEqual(snapshot.rows, [[null]], 'normal agent replies must not persist a second copy of the prompt')
          if (kind === 'CLI command') {
            const messages = manager.getMessages(chat.id)
            assert.deepEqual(
              messages.map((message) => message.content),
              [common.userMessage, scenario.text]
            )
            assert.ok(messages[1].contentBlocks?.some((block) => block.type === 'think'))
            assert.equal(
              messages[1].contentBlocks?.some((block) => block.type === 'error'),
              truncated
            )
            assert.deepEqual(manager.getAIChatTokenUsage(chat.id), expectedUsage)
            if (scenario.text) {
              assert.equal(manager.getHistoryForAgent(chat.id).at(-1)?.content, scenario.text)
            }
          }
        })
      }
    }
  } finally {
    manager.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
