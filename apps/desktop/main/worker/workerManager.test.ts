import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { withDataDirImportLock, ImportInProgressError } from '@openchatlab/node-runtime/src/import/import-lock'

class TestWorker extends EventEmitter {
  static current: TestWorker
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

test('desktop worker keeps the import lock and source until the actual write settles', async (t) => {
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
    t.mock.timers.tick(601_000)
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
  thread.emit('exit', 1)
  await assert.rejects(unknown, /Restart ChatLab/)
  await assert.rejects(worker.autoImport(file), /Restart ChatLab/)
  assert.equal(readFileSync(existing, 'utf8'), 'previous')
})
