import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { withDataDirImportLock, ImportInProgressError } from '@openchatlab/node-runtime/src/import/import-lock'

class TestWorker extends EventEmitter {
  static current: TestWorker
  readonly termination = Promise.withResolvers<number>()
  terminating = false

  terminate() {
    this.terminating = true
    return this.termination.promise
  }

  exit(code = 0) {
    this.emit('exit', code)
    this.termination.resolve(code)
  }

  readonly requests = new Map<string, string>()

  constructor() {
    super()
    TestWorker.current = this
  }

  postMessage({ type, id }: { type: string; id: string }) {
    this.requests.set(type, id)
  }

  reply(type: string, result: unknown) {
    const id = this.requests.get(type)
    assert.ok(id, type)
    this.requests.delete(type)
    this.emit('message', { id, success: true, result })
  }
}

test('desktop worker preserves unfinished work across deadlines, deletion and shutdown', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'worker-import-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const here = () => dir
  await mock.module('electron', { namedExports: { app: { isPackaged: false, getVersion: () => '1.0.0' } } })
  await mock.module('worker_threads', { namedExports: { Worker: TestWorker } })
  await mock.module('../paths/locations', {
    namedExports: {
      getDatabaseDir: here,
      getCacheDir: here,
      getTempDir: here,
      getLogsDir: here,
      ensureDir: () => undefined,
    },
  })
  await mock.module('../paths/provider', {
    namedExports: {
      getPathProvider: () => ({
        getSystemDir: here,
        getUserDataDir: here,
        getDatabaseDir: here,
        getCacheDir: here,
      }),
    },
  })
  await mock.module('../runtime/native-sqlite', { namedExports: { resolveDesktopNativeBinding: () => undefined } })
  await mock.module('@openchatlab/node-runtime', {
    namedExports: {
      ...(await import('@openchatlab/node-runtime/src/import/import-lock')),
      ...(await import('@openchatlab/node-runtime/src/services/import-service')),
      ...(await import('@openchatlab/node-runtime/src/migrations/chat-db-migrations')),
      ...(await import('@openchatlab/node-runtime/src/import/batch-coordinator')),
      ...(await import('@openchatlab/node-runtime/src/logging/app-logger')),
      ...(await import('@openchatlab/node-runtime/src/database-manager')),
    },
  })
  await t.test('stopping an unused runtime creates no thread', async () => {
    const load = createRequire(import.meta.url)
    const moduleId = load.resolve('./workerClient.ts')
    const cold = load(moduleId) as typeof import('./workerClient')
    await cold.closeWorkerAsync()
    assert.equal(TestWorker.current, undefined)
    await assert.rejects(cold.sendToWorker('getSession', { sessionId: 'session' }), /stopping/)
    delete load.cache[moduleId]
  })

  const worker = await import('./workerManager.js')
  await worker.closeDatabase('unused')
  assert.equal(TestWorker.current, undefined)
  const file = join(dir, 'source.json')
  const meta = join(dir, '.chatlab-meta.json')
  const commit = { sessionId: 'session', created: false, schemaVersion: 6 }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const [type, start] of [
    ['streamImport', () => worker.streamImport(file)],
    ['autoImport', () => worker.autoImport(file)],
    ['incrementalImport', () => worker.incrementalImport('session', file)],
    ['pushImport', () => worker.pushImport('session', { messages: [] } as Parameters<typeof worker.pushImport>[1])],
  ] as const) {
    writeFileSync(file, '{}')
    rmSync(meta, { force: true })
    const result = start().finally(() => rmSync(file))
    // Handle an early rejection until we can check the lock.
    void result.catch(() => {})
    await turn()
    const thread = TestWorker.current
    const timedOut = assert.rejects(worker.getHourlyActivity('session'), /timeout/)
    t.mock.timers.tick(601_000)
    await timedOut
    assert.equal(thread.terminating, false)
    await turn()
    await assert.rejects(
      withDataDirImportLock(dir, async () => {}),
      ImportInProgressError
    )
    assert.ok(existsSync(file), type)
    thread.reply(
      type,
      type === 'pushImport' ? { ok: true, result: {}, commit: { ...commit } } : { success: true, commit: { ...commit } }
    )
    assert.ok(!('commit' in (await result)))
    assert.equal(JSON.parse(readFileSync(meta, 'utf8')).minRuntimeVersion, '0.25.1')
    assert.ok(!existsSync(file))
    await withDataDirImportLock(dir, async () => {})
  }

  await t.test('batch cancellation acknowledges the request without prematurely releasing the writer', async () => {
    const result = worker.autoImportBatch('batch', [{ id: 'item', filePath: file }])
    const cancel = worker.cancelAutoImportBatch('batch')
    TestWorker.current.reply('cancelAutoImportBatch', true)
    await cancel
    await assert.rejects(
      withDataDirImportLock(dir, async () => {}),
      ImportInProgressError
    )
    TestWorker.current.reply('autoImportBatch', [{ id: 'item', status: 'cancelled' }])
    assert.deepEqual(await result, [{ id: 'item', status: 'cancelled' }])
    await withDataDirImportLock(dir, async () => {})
  })

  const expireRead = async () => {
    const timedOut = assert.rejects(worker.getHourlyActivity('session'), /timeout/)
    t.mock.timers.tick(60_001)
    await timedOut
  }

  await t.test('a delayed export survives a simultaneous read timeout and returns the complete file', async () => {
    const exporting = worker.exportFilterResultToFile({ sessionId: 'session', sessionName: 'Test', outputDir: dir })
    void exporting.catch(() => {})
    const thread = TestWorker.current
    t.mock.timers.tick(601_000)
    await expireRead()
    assert.equal(thread.terminating, false)
    const filePath = join(dir, 'export.txt')
    writeFileSync(filePath, 'first line\nlast line')
    thread.reply('exportFilterResultToFile', { success: true, filePath })
    assert.equal(readFileSync((await exporting).filePath!, 'utf8'), 'first line\nlast line')
  })

  await t.test('a query deadline cannot discard a pending legacy schema change', async () => {
    const thread = TestWorker.current
    const waiting = assert.rejects(worker.getMemberActivity('session'), /timeout/)
    t.mock.timers.tick(60_001)
    await waiting
    await expireRead()
    assert.equal(thread.terminating, false)
    thread.reply('getMemberActivity', [])
  })

  await t.test('a late exit from a timed out reader does not affect its replacement', async () => {
    const old = TestWorker.current
    await expireRead()
    assert.equal(old.terminating, true)
    const next = worker.getSession('session')
    const current = TestWorker.current
    assert.notEqual(current, old)
    old.exit()
    current.reply('getSession', { id: 'session' })
    assert.equal((await next).id, 'session')
  })

  const closing = worker.prepareWorkerSessionDelete('session')
  await assert.rejects(worker.getSession('session'), { statusCode: 409 })
  const unrelated = worker.getSession('other')
  TestWorker.current.reply('getSession', { id: 'other' })
  assert.equal((await unrelated).id, 'other')
  TestWorker.current.reply('closeDatabase', undefined)
  const release = await closing
  await assert.rejects(worker.getSession('session'), { statusCode: 409 })
  release()
  const reopened = worker.getSession('session')
  TestWorker.current.reply('getSession', null)
  assert.equal(await reopened, null)

  const existing = join(dir, 'session.db')
  writeFileSync(existing, 'previous')
  const late = worker.streamImport(file, () => {
    throw new Error('page closed')
  })
  await turn()
  const thread = TestWorker.current
  thread.emit('message', { id: thread.requests.get('streamImport'), type: 'progress', payload: {} })
  writeFileSync(meta, 'invalid')
  thread.reply('streamImport', { success: true, commit: { ...commit } })
  await assert.rejects(late)
  assert.equal(readFileSync(existing, 'utf8'), 'previous')
  rmSync(meta)
  const unknown = worker.autoImport(file)
  await turn()
  thread.exit(1)
  await assert.rejects(unknown, /Restart ChatLab/)
  await assert.rejects(worker.autoImport(file), /Restart ChatLab/)
  assert.equal(readFileSync(existing, 'utf8'), 'previous')

  await t.test('concurrent shutdown waits for side effects and the actual thread exit', async () => {
    const writing = worker.exportFilterResultToFile({ sessionId: 'other', sessionName: 'Other', outputDir: dir })
    const current = TestWorker.current
    await expireRead()
    assert.equal(current.terminating, false)
    let stopped = false
    const closing = worker.closeWorkerAsync()
    assert.equal(closing, worker.closeWorkerAsync())
    void closing.then(() => {
      stopped = true
    })
    await turn()
    await assert.rejects(worker.getSession('session'), /stopping/)
    assert.equal(current.requests.has('closeAll'), false)
    current.reply('exportFilterResultToFile', { success: true })
    assert.ok((await writing).success)
    await turn()
    current.reply('closeAll', true)
    await turn()
    assert.equal(current.terminating, true)
    assert.equal(stopped, false)
    current.exit()
    await closing
    assert.equal(stopped, true)
    await assert.rejects(worker.getSession('session'), /stopping/)
    assert.equal(TestWorker.current, current)
  })
})
