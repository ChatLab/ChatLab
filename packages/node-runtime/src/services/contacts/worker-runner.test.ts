/**
 * Run: pnpm test -- packages/node-runtime/src/services/contacts/worker-runner.test.ts
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { AnalysisWorkers } from '../analysis-worker'
import { resolveDefaultContactsWorkerEntryUrl } from './worker-runner'

test('contacts worker runner resolves source worker entry in TypeScript dev mode', () => {
  const entry = resolveDefaultContactsWorkerEntryUrl(
    'file:///repo/packages/node-runtime/src/services/contacts/worker-runner.ts'
  )

  assert.equal(entry.href, 'file:///repo/packages/node-runtime/src/services/contacts/worker-entry.ts')
})

test('contacts worker runner resolves bundled CLI worker entry next to mjs bundle', () => {
  const entry = resolveDefaultContactsWorkerEntryUrl('file:///app/cli/dist/index.mjs')

  assert.equal(entry.href, 'file:///app/cli/dist/contacts-worker.mjs')
})

test('contacts worker runner resolves bundled Desktop worker entry when sibling source entry is absent', () => {
  const entry = resolveDefaultContactsWorkerEntryUrl('file:///app/dist/main/index.js', () => false)

  assert.equal(entry.href, 'file:///app/dist/main/contacts-worker.js')
})

test('contacts worker runner keeps node-runtime sibling worker entry when it exists', () => {
  const entry = resolveDefaultContactsWorkerEntryUrl(
    'file:///repo/packages/node-runtime/dist/services/contacts/worker-runner.js',
    (url) => url.href.endsWith('/worker-entry.js')
  )

  assert.equal(entry.href, 'file:///repo/packages/node-runtime/dist/services/contacts/worker-entry.js')
})

for (const action of ['success', 'abort', 'exit']) {
  test('analysis shutdown waits for thread exit after ' + action, async () => {
    const workers = new AnalysisWorkers()
    const termination = Promise.withResolvers<number>()
    const worker = Object.assign(new EventEmitter(), { terminate: () => termination.promise })
    const controller = new AbortController()
    const result = workers.run(
      () => worker as unknown as Worker,
      controller.signal,
      () => {},
      'test'
    )
    if (action === 'success') {
      worker.emit('message', { type: 'success', snapshot: { count: 1 } })
      assert.deepEqual(await result, { count: 1 })
    } else {
      if (action === 'abort') controller.abort()
      else worker.emit('exit', 0)
      await assert.rejects(result, action === 'abort' ? /aborted/ : /exited/)
    }
    let closed = false
    const stop = workers.close()
    assert.equal(workers.close(), stop)
    void stop.then(() => {
      closed = true
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(closed, action === 'exit')
    termination.resolve(1)
    await stop
    await assert.rejects(
      workers.run(
        () => {
          throw new Error('unexpected worker')
        },
        new AbortController().signal,
        () => {},
        'test'
      ),
      /aborted/
    )
  })
}
