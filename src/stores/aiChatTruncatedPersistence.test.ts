import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { AIChatManager } from '../../packages/node-runtime/src/ai/chats'
import type { AgentStreamChunk, AgentStreamParams } from '@/services/ai-stream/types'

test('generated turns keep the correct history, usage and save outcome', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'chatlab-truncated-edit-'))
  const manager = new AIChatManager(dir, { nativeBinding: process.env.CHATLAB_TEST_SQLITE_NATIVE_BINDING })
  const usage = { promptTokens: 100, completionTokens: 25, totalTokens: 125, cacheReadTokens: 0, cacheWriteTokens: 0 }
  let events: AgentStreamChunk[] = []
  let onStream: ((id: string) => Promise<void>) | undefined
  let nextHistory: ReturnType<AIChatManager['getHistoryForAgent']> = []
  let request: AgentStreamParams
  let memoryLink: unknown
  const aiService = {
    linkAIMemorySources: async (input: unknown) => {
      memoryLink = input
    },
    getAIChat: async (id: string) => manager.getAIChat(id),
    getMessages: async (id: string) => manager.getMessages(id),
    getAIChatTokenUsage: async (id: string) => manager.getAIChatTokenUsage(id),
    addMessagePair: async (...args: Parameters<AIChatManager['addMessagePair']>) => manager.addMessagePair(...args),
    replaceLatestMessageRound: async (...args: Parameters<AIChatManager['replaceLatestMessageRound']>) =>
      manager.replaceLatestMessageRound(...args),
  }
  try {
    await t.mock.module('@/stores/session', {
      namedExports: { useSessionStore: () => ({ getSessionById: (id: string) => ({ ownerId: id + '-owner' }) }) },
    })
    await t.mock.module('@/stores/settings', {
      namedExports: {
        useSettingsStore: () => ({
          aiPreprocessConfig: {
            dataCleaning: false,
            mergeConsecutive: false,
            mergeWindowSeconds: 180,
            blacklistKeywords: [],
            denoise: false,
            desensitize: false,
            desensitizeRules: [],
            anonymizeNames: false,
          },
        }),
      },
    })
    await t.mock.module('@/stores/llm', { namedExports: { useLLMStore: () => ({}) } })
    await t.mock.module('@/services', {
      namedExports: {
        useAIService: () => aiService,
        useDataService: () => ({
          getMembers: async (id: string) => [{ platformId: id + '-owner', accountName: 'Owner', aliases: [] }],
        }),
        useLLMService: () => ({ hasConfig: async () => true }),
      },
    })
    await t.mock.module('@/services/product-analytics', { namedExports: { trackProductEvent: () => undefined } })
    // Keep the real stream service: an error followed by done must still yield success=false.
    await t.mock.module('@/services/utils/sse', {
      namedExports: {
        fetchSSE: async (options: {
          body: AgentStreamParams & { aiChatId: string }
          onEvent: (event: { event: string; data: string }) => void
        }) => {
          request = options.body
          await onStream?.(options.body.aiChatId)
          nextHistory = manager.getHistoryForAgent(options.body.aiChatId, undefined, options.body.historyLeafMessageId)
          for (const event of events) options.onEvent({ event: event.type, data: JSON.stringify(event) })
        },
      },
    })

    const { useAIChatStore } = await import('./aiChat')
    function openFixture() {
      setActivePinia(createPinia())
      const store = useAIChatStore()
      const { chatKey, state } = store.ensureSessionState({
        sessionId: 'session-1',
        sessionName: 'Fixture',
        chatType: 'private',
        locale: 'zh-CN',
      })
      const a = manager.createAIChat('session-1', 'A', 'general_cn')
      const original = manager.addMessagePair(a.id, { content: 'Original' }, { content: 'Before' })
      events = [
        { type: 'content', content: 'Answer' },
        { type: 'done', isFinished: true, usage: { ...usage, promptTokens: 5, completionTokens: 2, totalTokens: 7 } },
      ]
      return { store, state, chatKey, a, original }
    }

    for (const action of ['send', 'edit']) {
      await t.test(action + ' continues in A while reading B', async () => {
        const { store, state, chatKey, a, original } = openFixture()
        const b = manager.createAIChat('session-1', 'B', 'general_en')
        manager.addMessagePair(
          b.id,
          { content: 'Other' },
          { content: 'Reading', tokenUsage: { ...usage, promptTokens: 12, completionTokens: 8, totalTokens: 20 } }
        )
        await store.loadAIChat(chatKey, a.id)
        const started = Promise.withResolvers<string>()
        const finish = Promise.withResolvers<void>()
        onStream = async (id) => {
          started.resolve(id)
          await finish.promise
        }
        const pending =
          action === 'edit'
            ? store.editMessageAndRegenerate(chatKey, original.userMessage.id, 'Edited')
            : store.sendMessage(chatKey, 'Next')
        assert.equal(await started.promise, a.id)
        await store.loadAIChat(chatKey, b.id)
        assert.equal(store.startNewAIChat(chatKey), false)
        assert.equal(store.isDisplayedChatGenerating(chatKey), false)
        assert.equal(store.focusActiveTaskAIChat(), true)
        assert.equal(store.isDisplayedChatGenerating(chatKey), true)
        assert.equal(state.currentAIChatId, a.id)
        await store.loadAIChat(chatKey, b.id)
        finish.resolve()
        const result = await pending
        onStream = undefined
        assert.equal(result.success, true)
        assert.equal(state.currentAIChatId, b.id)
        assert.equal(state.sessionTokenUsage.totalTokens, 20)
        assert.equal(state.agentStatus, null)
        assert.equal(state.selectedAssistantId, 'general_en')
        assert.deepEqual(
          state.messages.map((m) => m.content),
          ['Other', 'Reading']
        )
        assert.equal(manager.getAIChatTokenUsage(b.id).totalTokens, 20)
        assert.equal(manager.getAIChatTokenUsage(a.id).totalTokens, 7)
        await store.loadAIChat(chatKey, a.id)
        assert.equal(state.sessionTokenUsage.totalTokens, 7)
        assert.deepEqual(
          manager.getMessages(a.id).map((m) => m.content),
          action === 'send' ? ['Original', 'Before', 'Next', 'Answer'] : ['Edited', 'Answer']
        )
      })
    }

    for (const action of ['send', 'edit']) {
      await t.test(action + ' preserves the same ordered skill, plan, tool, chart and evidence blocks', async () => {
        const { store, state, chatKey, a, original } = openFixture()
        await store.loadAIChat(chatKey, a.id)
        const skill = { id: 'chart_runtime', name: 'Chart Assistant' }
        const toolName = 'retrieve_chat_evidence'
        events = [
          { type: 'plan_delta', planDelta: 'checking' },
          {
            type: 'plan',
            plan: {
              type: 'plan',
              version: 1,
              status: 'created',
              plan: {
                version: 1,
                title: 'Check',
                route: 'planned_execution',
                intent: 'evidence',
                steps: [],
                successCriteria: [],
              },
            },
          },
          { type: 'think', content: 'Looking' },
          { type: 'content', content: 'First' },
          { type: 'tool_start', toolName, toolCallId: 'left' },
          { type: 'tool_start', toolName, toolCallId: 'right' },
          { type: 'tool_update', toolName, toolCallId: 'left', toolProgress: { phase: 'searching' } },
          { type: 'tool_result', toolName, toolCallId: 'right', toolIsError: true, toolResult: 'No result' },
          {
            type: 'tool_result',
            toolName,
            toolCallId: 'left',
            toolResult: { details: { evidence: { version: 1, query: 'topic', groups: [] } } },
          },
          { type: 'turn_end', hadToolCalls: true },
          { type: 'tool_start', toolName: 'render_chart', toolCallId: 'chart' },
          {
            type: 'tool_result',
            toolName: 'render_chart',
            toolCallId: 'chart',
            toolResult: {
              details: { chart: { version: 1, spec: { type: 'line' }, dataset: { columns: [], rows: [] } } },
            },
          },
          { type: 'content', content: ' answer' },
          { type: 'turn_end', hadToolCalls: false },
          { type: 'done', isFinished: true, usage },
        ]
        const pending =
          action === 'send'
            ? store.sendMessage(chatKey, 'Question', { skill })
            : store.editMessageAndRegenerate(chatKey, original.userMessage.id, 'Question', { skill })
        skill.id = 'later'
        assert.deepEqual(await pending, { success: true })
        assert.equal(request.assistantId, 'general_cn')
        assert.equal(request.skillId, 'chart_runtime')
        assert.equal(request.enableAutoSkill, undefined)
        assert.equal(request.chartAutoMode, undefined)
        assert.equal(request.historyLeafMessageId, action === 'edit' ? null : undefined)
        assert.equal(request.ownerInfo?.displayName, 'Owner')
        assert.equal(state.sessionTokenUsage.totalTokens, usage.totalTokens)
        const blocks = state.messages.at(-1)!.contentBlocks!
        assert.deepEqual(
          blocks.map((b) => b.type),
          ['skill', 'plan', 'think', 'text', 'tool', 'tool', 'evidence', 'chart', 'text']
        )
        assert.deepEqual(
          blocks.filter((b) => b.type === 'tool').map((b) => [b.tool.toolCallId, b.tool.status]),
          [
            ['left', 'done'],
            ['right', 'error'],
          ]
        )
        assert.equal(blocks.find((b) => b.type === 'plan')?.status, 'done')
        assert.deepEqual(manager.getMessages(a.id).at(-1)?.contentBlocks, JSON.parse(JSON.stringify(blocks)))
        assert.equal(manager.getMessages(a.id).at(-1)?.content, 'First answer')
        events = [{ type: 'content', content: 'Next' }, { type: 'done' }]
        await store.sendMessage(chatKey, 'Continue')
        assert.equal(nextHistory.at(-1)?.content, 'First answer')
        assert.equal(request.skillId, undefined)
        assert.equal(request.enableAutoSkill, true)
      })
    }

    await t.test(
      'global analysis keeps its own default, references and memory links without using session skills',
      async () => {
        const { store, state, chatKey } = openFixture()
        store.startNewAIChat(chatKey, { assistantId: 'custom' })
        const global = store.ensureGlobalState('en-US')
        const chat = manager.createGlobalAIChat('Global', 'general_en')
        await store.loadAIChat(global.chatKey, chat.id)
        const entityRefs = [{ type: 'contact' as const, contactKey: 'contact-1', displayName: 'Jo' }]
        events = [
          { type: 'memory_change', memoryId: 'preference', provenanceToken: 'test' },
          { type: 'tool_start', toolName: 'search_messages', toolCallId: 'cross' },
          {
            type: 'tool_result',
            toolName: 'search_messages',
            toolCallId: 'cross',
            toolResult: { details: { crossChatEvidence: { version: 1, query: 'Jo', sources: [], coverage: {} } } },
          },
          { type: 'content', content: 'Answer' },
          { type: 'done', usage },
        ]
        const result = await store.sendMessage(global.chatKey, 'Find @Jo', {
          entityRefs,
          skill: { id: 'local', name: 'Local' },
        })
        assert.ok(result.success)
        assert.equal(request.assistantId, 'general_en')
        assert.equal(request.sessionId, undefined)
        assert.equal(request.ownerInfo, undefined)
        assert.equal(request.skillId, undefined)
        assert.equal(request.enableAutoSkill, undefined)
        assert.deepEqual(request.entityRefs, entityRefs)
        const [user, answer] = manager.getMessages(chat.id)
        assert.deepEqual(user.entityRefs, entityRefs)
        assert.deepEqual(
          global.state.messages.at(-1)?.contentBlocks?.map((b) => b.type),
          ['tool', 'cross_chat_evidence', 'text']
        )
        assert.deepEqual(memoryLink, {
          aiChatId: chat.id,
          userMessageId: user.id,
          assistantMessageId: answer.id,
          memoryIds: ['preference'],
          provenanceToken: 'test',
        })
        assert.equal(state.selectedAssistantId, 'custom')
      }
    )

    for (const failure of ['rejected', 'lost response', 'usage', 'unconfirmed']) {
      await t.test('edit with ' + failure, async (t) => {
        const { store, state, chatKey, a, original } = openFixture()
        await store.loadAIChat(chatKey, a.id)
        const fail = async () => {
          throw new Error('unavailable')
        }
        if (failure === 'usage') t.mock.method(aiService, 'getAIChatTokenUsage', fail, { times: 1 })
        else {
          t.mock.method(
            aiService,
            'replaceLatestMessageRound',
            async (...args: Parameters<AIChatManager['replaceLatestMessageRound']>) => {
              if (failure !== 'rejected') manager.replaceLatestMessageRound(...args)
              return fail()
            }
          )
          if (failure === 'unconfirmed') t.mock.method(aiService, 'getMessages', fail, { times: 1 })
        }
        const result = await store.editMessageAndRegenerate(chatKey, original.userMessage.id, 'Edited')
        assert.equal(result.success, failure === 'usage' || failure === 'lost response')
        const expected = failure === 'rejected' ? ['Original', 'Before'] : ['Edited', 'Answer']
        assert.deepEqual(
          manager.getMessages(a.id).map((m) => m.content),
          expected
        )
        assert.deepEqual(
          state.messages.map((m) => m.content),
          expected
        )
        assert.equal(
          state.editNotice,
          failure === 'rejected'
            ? 'failed'
            : failure === 'usage'
              ? 'usagePending'
              : failure === 'unconfirmed'
                ? 'saveUnknown'
                : null
        )
        await store.loadAIChat(chatKey, a.id)
        assert.deepEqual(
          state.messages.map((m) => m.content),
          expected
        )
        assert.equal(state.sessionTokenUsage.totalTokens, failure === 'rejected' ? 0 : 7)
      })
    }

    for (const scenario of [
      { name: 'partial answer', text: 'Partial answer about Project Cedar', errorName: 'OutputLimitError' },
      { name: 'thinking only', text: '', errorName: 'OutputLimitError' },
      { name: 'configuration failure', text: '', errorName: 'ConfigError' },
    ]) {
      await t.test(scenario.name, async () => {
        setActivePinia(createPinia())
        const store = useAIChatStore()
        const chat = manager.createAIChat('session-1', scenario.name, 'general_cn')
        const original = manager.addMessagePair(
          chat.id,
          { content: 'Original question' },
          { content: 'Original answer' }
        )
        const { chatKey, state } = store.ensureSessionState({
          sessionId: 'session-1',
          sessionName: 'Fixture',
          chatType: 'private',
          locale: 'zh-CN',
        })
        await store.loadAIChat(chatKey, chat.id)
        const truncated = scenario.errorName === 'OutputLimitError'
        events = []
        if (truncated) {
          events.push(
            { type: 'think', content: 'Checking the evidence.', thinkTag: 'thinking' },
            { type: 'content', content: scenario.text }
          )
        }
        events.push(
          { type: 'error', error: { name: scenario.errorName, message: 'Generation was interrupted.' } },
          { type: 'done', isFinished: true, ...(truncated ? { usage } : {}) }
        )
        const result = await store.editMessageAndRegenerate(chatKey, original.userMessage.id, 'Edited question')
        assert.deepEqual(result, { success: false, reason: 'error' })
        const expectedContents = truncated
          ? ['Edited question', scenario.text]
          : ['Original question', 'Original answer']
        assert.deepEqual(
          state.messages.map((message) => message.content),
          expectedContents
        )
        assert.deepEqual(
          manager.getMessages(chat.id).map((message) => message.content),
          expectedContents
        )
        assert.equal(manager.getAIChatTokenUsage(chat.id).totalTokens, truncated ? usage.totalTokens : 0)
        if (!truncated) return
        const savedAnswer = manager.getMessages(chat.id)[1]
        assert.ok(savedAnswer.contentBlocks?.some((block) => block.type === 'think'))
        assert.ok(
          savedAnswer.contentBlocks?.some((block) => block.type === 'error' && block.error.name === 'OutputLimitError')
        )
        // Re-open the database, then load the stored turn into a fresh frontend store.
        manager.close()
        setActivePinia(createPinia())
        const reloadedStore = useAIChatStore()
        const reloaded = reloadedStore.ensureSessionState({
          sessionId: 'session-1',
          sessionName: 'Fixture',
          chatType: 'private',
          locale: 'zh-CN',
        })
        await reloadedStore.loadAIChat(reloaded.chatKey, chat.id)
        assert.deepEqual(
          reloaded.state.messages.map((message) => message.content),
          expectedContents
        )
        events = [
          { type: 'content', content: 'Continued answer' },
          { type: 'done', isFinished: true },
        ]
        assert.deepEqual(await reloadedStore.sendMessage(reloaded.chatKey, 'Continue'), { success: true })
        assert.ok(nextHistory.some((message) => message.role === 'user' && message.content === 'Edited question'))
        if (scenario.text) assert.equal(nextHistory.at(-1)?.content, scenario.text)
        assert.equal(manager.getMessages(chat.id).at(-1)?.content, 'Continued answer')
      })
    }
  } finally {
    manager.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
