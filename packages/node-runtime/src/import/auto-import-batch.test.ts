import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { AutoImportDeps } from './auto-importer'
import { autoImportBatch } from './auto-import-batch'
import type { ImportProgressCallback } from './streaming-importer'

test('parallelizes distinct explicit targets and serializes identical targets', async () => {
  const activeTargets = new Set<string>()
  const existingSessions = new Set(['existing'])
  let active = 0
  let maxActive = 0
  const creates: string[] = []
  const appends: Array<{ sessionId: string; filePath: string }> = []

  const enter = async (target: string) => {
    assert.equal(activeTargets.has(target), false)
    activeTargets.add(target)
    active++
    maxActive = Math.max(maxActive, active)
    await delay(4)
    active--
    activeTargets.delete(target)
  }
  const deps: AutoImportDeps = {
    listSessionIds: () => [...existingSessions],
    openReadonly: () => {
      throw new Error('Automatic matching is not expected')
    },
    sessionExists: (sessionId) => existingSessions.has(sessionId),
    async createSession(filePath, _formatOptions, sessionId) {
      creates.push(filePath)
      assert.ok(sessionId)
      await enter(`session:${sessionId}`)
      existingSessions.add(sessionId)
      return { success: true, sessionId }
    },
    async appendSession(sessionId, filePath) {
      appends.push({ sessionId, filePath })
      await enter(`session:${sessionId}`)
      return { success: true, newMessageCount: 1 }
    },
  }

  const results = await autoImportBatch(
    [
      { filePath: 'group-a-1', sessionId: 'created-a' },
      { filePath: 'group-b', sessionId: 'created-b' },
      { filePath: 'group-a-2', sessionId: 'created-a' },
      { filePath: 'existing-1', sessionId: 'existing' },
      { filePath: 'existing-2', sessionId: 'existing' },
    ].map(({ filePath, sessionId }) => ({
      id: filePath,
      filePath,
      options: { explicitSessionId: sessionId },
    })),
    deps,
    { concurrency: 2 }
  )

  assert.equal(maxActive, 2)
  assert.deepEqual(creates.sort(), ['group-a-1', 'group-b'])
  assert.deepEqual(
    appends.sort((left, right) => left.filePath.localeCompare(right.filePath)),
    [
      { sessionId: 'existing', filePath: 'existing-1' },
      { sessionId: 'existing', filePath: 'existing-2' },
      { sessionId: 'created-a', filePath: 'group-a-2' },
    ]
  )
  assert.deepEqual(
    results.map((result) => result.status),
    ['success', 'success', 'success', 'success', 'success']
  )
})

for (const scenario of ['stable-id', 'trailing-messages', 'after-explicit'] as const) {
  test(`uses the newly created session when the next item matches by ${scenario}`, async () => {
    let createdSessionId: string | undefined
    const creates: string[] = []
    const appends: Array<{ sessionId: string; filePath: string }> = []
    const deps: AutoImportDeps = {
      listSessionIds: () => (createdSessionId ? [createdSessionId] : []),
      openReadonly: () => {
        throw new Error('Matcher is stubbed')
      },
      sessionExists: (sessionId) => sessionId === createdSessionId,
      resolveTarget: async () =>
        createdSessionId
          ? {
              action: 'incremental',
              sessionId: createdSessionId,
              matchedBy: scenario === 'stable-id' ? 'stable-id' : 'trailing-messages',
            }
          : { action: 'create', reason: 'no-match' },
      async createSession(filePath, _options, sessionId) {
        creates.push(filePath)
        createdSessionId = sessionId ?? 'created'
        return { success: true, sessionId: createdSessionId }
      },
      async appendSession(sessionId, filePath) {
        appends.push({ sessionId, filePath })
        return { success: true, newMessageCount: 1 }
      },
    }
    const results = await autoImportBatch(
      [
        {
          id: 'first',
          filePath: 'first',
          options: scenario === 'after-explicit' ? { explicitSessionId: 'created' } : undefined,
        },
        { id: 'second', filePath: 'second' },
      ],
      deps,
      { concurrency: 2 }
    )
    assert.deepEqual(creates, ['first'])
    assert.deepEqual(appends, [{ sessionId: 'created', filePath: 'second' }])
    assert.deepEqual(
      results.map((r) => r.status),
      ['success', 'success']
    )
    assert.equal(
      results[1].status === 'success' && results[1].result.matchedBy,
      scenario === 'stable-id' ? 'stable-id' : 'trailing-messages'
    )
  })
}

test('matches against the updated tail after an earlier append changes the target tail', async () => {
  let firstAppendFinished = false
  const appends: string[] = []
  const creates: string[] = []
  const deps: AutoImportDeps = {
    listSessionIds: () => ['existing'],
    openReadonly: () => {
      throw new Error('Automatic matching is not expected')
    },
    sessionExists: (sessionId) => sessionId === 'existing',
    resolveTarget: async () =>
      firstAppendFinished
        ? { action: 'create', reason: 'no-match' }
        : { action: 'incremental', sessionId: 'existing', matchedBy: 'trailing-messages' },
    async createSession(filePath) {
      creates.push(filePath)
      return { success: true, sessionId: 'created' }
    },
    async appendSession(_sessionId, filePath) {
      appends.push(filePath)
      firstAppendFinished = true
      return { success: true, newMessageCount: 1 }
    },
  }
  const results = await autoImportBatch(
    [
      { id: 'first', filePath: 'first' },
      { id: 'second', filePath: 'second' },
    ],
    deps,
    {
      concurrency: 2,
    }
  )

  assert.deepEqual(appends, ['first'])
  assert.deepEqual(creates, ['second'])
  assert.deepEqual(
    results.map((result) => result.status),
    ['success', 'success']
  )
})

test('continues with later files when an automatic match fails', async () => {
  const deps: AutoImportDeps = {
    listSessionIds: () => [],
    sessionExists: () => false,
    openReadonly: () => {
      throw new Error('Matcher is stubbed')
    },
    resolveTarget: async (path) => {
      if (path === 'broken') throw new Error('Invalid input')
      return { action: 'create', reason: 'no-match' }
    },
    createSession: async () => ({ success: true, sessionId: 'created' }),
    appendSession: async () => {
      throw new Error('Unexpected append')
    },
  }
  const result = await autoImportBatch(
    ['broken', 'valid'].map((id) => ({ id, filePath: id })),
    deps,
    { concurrency: 2 }
  )
  assert.deepEqual(
    result.map((r) => [r.id, r.status]),
    [
      ['broken', 'failed'],
      ['valid', 'success'],
    ]
  )
})

test('starts each item before forwarding its create and append write progress', async () => {
  const runCase = async (mode: 'create' | 'append') => {
    const events: string[] = []
    const deps: AutoImportDeps = {
      listSessionIds: () => (mode === 'append' ? ['existing'] : []),
      openReadonly: () => {
        throw new Error('Automatic matching is not expected')
      },
      sessionExists: (sessionId) => mode === 'append' && sessionId === 'existing',
      async createSession(_filePath, _formatOptions, _sessionId, onProgress?: ImportProgressCallback) {
        onProgress?.({
          stage: 'saving',
          percentage: 50,
          message: 'writing',
          bytesRead: 0,
          totalBytes: 0,
          messagesProcessed: 1,
        })
        return { success: true, sessionId: 'created' }
      },
      async appendSession(_sessionId, _filePath, _formatOptions, onProgress?: ImportProgressCallback) {
        onProgress?.({
          stage: 'indexing',
          percentage: 75,
          message: 'indexing',
          bytesRead: 0,
          totalBytes: 0,
          messagesProcessed: 1,
        })
        return { success: true, newMessageCount: 1 }
      },
    }
    deps.resolveTarget = async (_filePath, matcherDeps) => {
      matcherDeps.onProgress?.({
        stage: 'detecting',
        percentage: 10,
        message: 'matching',
        bytesRead: 0,
        totalBytes: 0,
        messagesProcessed: 0,
      })
      return mode === 'create'
        ? { action: 'create', reason: 'no-match' }
        : { action: 'incremental', sessionId: 'existing', matchedBy: 'stable-id' }
    }
    await autoImportBatch([{ id: mode, filePath: `${mode}.json` }], deps, {
      onItemStart: () => events.push('start'),
      onItemProgress: (_item, _index, progress) => events.push(`progress:${progress.stage}`),
      onItemComplete: () => events.push('complete'),
    })

    return events
  }

  assert.deepEqual(await runCase('create'), ['start', 'progress:detecting', 'progress:saving', 'complete'])
  assert.deepEqual(await runCase('append'), ['start', 'progress:detecting', 'progress:indexing', 'complete'])
})

test('keeps queued files pending and never starts them after cancellation during a write', async () => {
  const controller = new AbortController()
  const events: string[] = []
  const deps: AutoImportDeps = {
    sessionExists: () => false,
    listSessionIds: () => [],
    openReadonly: () => {
      throw new Error('No existing sessions')
    },
    resolveTarget: async () => ({ action: 'create', reason: 'no-match' }),
    async createSession(_filePath, _options, sessionId) {
      controller.abort()
      return { success: true, sessionId }
    },
    async appendSession() {
      throw new Error('Unexpected append')
    },
  }
  const results = await autoImportBatch(
    [
      { id: 'first', filePath: 'first', options: { explicitSessionId: 'a' } },
      { id: 'second', filePath: 'second', options: { explicitSessionId: 'a' } },
      { id: 'auto', filePath: 'auto' },
      { id: 'last', filePath: 'last', options: { explicitSessionId: 'b' } },
    ],
    deps,
    {
      signal: controller.signal,
      concurrency: 3,
      onItemStart: (item) => events.push(item.id + ':start'),
      onItemComplete: (item, _, result) => events.push(item.id + ':' + result.status),
    }
  )
  assert.deepEqual(
    results.map((result) => result.status),
    ['success', 'cancelled', 'cancelled', 'cancelled']
  )
  assert.deepEqual(events.sort(), [
    'auto:cancelled',
    'first:start',
    'first:success',
    'last:cancelled',
    'second:cancelled',
  ])
})
