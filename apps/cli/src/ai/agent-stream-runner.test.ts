import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { AIChatManager, AgentStreamChunk, DatabaseManager, LLMConfigStore } from '@openchatlab/node-runtime'
import { createCliRunAgentStream } from './agent-stream-runner'

describe('CLI agent conversation target validation', () => {
  for (const [kind, error] of [
    ['global', 'ValidationError'],
    ['session', 'ConfigError'],
  ] as const) {
    it(`returns ${error} before opening a session database without a configured model`, async () => {
      let databaseOpenCalls = 0
      const dbManager = {
        pathProvider: { getAiDataDir: () => '/tmp/chatlab-agent-runner-test' },
        open() {
          databaseOpenCalls++
          throw new Error('session database must not be opened')
        },
      } as unknown as DatabaseManager
      const aiChatManager = {
        getAIChat: () => ({
          id: 'global-chat-1',
          sessionId: kind === 'session' ? 'private-session-1' : '',
          kind,
          title: null,
          assistantId: 'default',
          createdAt: 1,
          updatedAt: 1,
        }),
      } as unknown as AIChatManager
      const llmConfigStore = {
        getDefaultAssistantConfig: () => null,
      } as unknown as LLMConfigStore
      const events: AgentStreamChunk[] = []
      const runAgentStream = createCliRunAgentStream(dbManager, aiChatManager, { llmConfigStore })

      await runAgentStream(
        {
          userMessage: '分析一下',
          aiChatId: 'global-chat-1',
          sessionId: 'private-session-1',
        },
        (event) => events.push(event),
        new AbortController().signal
      )

      assert.equal(databaseOpenCalls, 0)
      assert.deepEqual(
        events.map((event) => event.type),
        ['error', 'done']
      )
      assert.equal((events[0].error as { name: string }).name, error)
    })
  }
})
