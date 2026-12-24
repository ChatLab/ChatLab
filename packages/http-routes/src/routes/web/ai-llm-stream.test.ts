import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { AiRouteContext } from '../../context/ai'

test('closing a server cancels only its own LLM streams and waits for response cleanup', async (t) => {
  const started = Promise.withResolvers<void>()
  const aborted = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await t.mock.module('@openchatlab/node-runtime', {
    namedExports: {
      buildPiModel: () => ({}),
      runSimpleLlmStream: async ({ abortSignal }: { abortSignal: AbortSignal }) => {
        abortSignal.addEventListener('abort', () => aborted.resolve(), { once: true })
        started.resolve()
        await release.promise
      },
    },
  })
  const { registerAiLlmStreamRoutes } = await import('./ai-llm-stream.js')
  const app = Fastify()
  const other = Fastify()
  const llmConfigStore = { getDefaultAssistantConfig: () => ({}) } as unknown as AiRouteContext['llmConfigStore']
  for (const server of [app, other]) registerAiLlmStreamRoutes(server, { llmConfigStore })
  const request = app
    .inject({ method: 'POST', url: '/_web/ai/llm/chat-stream', payload: { messages: [] } })
    .then((response) => response.statusCode)
  await started.promise
  let cancelled = false
  void aborted.promise.then(() => {
    cancelled = true
  })
  await other.close()
  assert.equal(cancelled, false)
  let closed = false
  const closing = app.close().then(() => {
    closed = true
  })
  await aborted.promise
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(closed, false)
  release.resolve()
  await closing
  assert.equal(await request, 200)
})
