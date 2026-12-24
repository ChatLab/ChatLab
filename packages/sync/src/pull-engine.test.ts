import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as os from 'os'
import * as path from 'path'
import { PullEngine } from './pull-engine'
import { DataSourceManager, DataSourceConfigError } from './data-source-manager'
import type {
  DataSource,
  DataImporter,
  FetchParams,
  HttpFetcher,
  ImportSession,
  SyncLogger,
  SyncNotifier,
} from './types'

const tempFiles: string[] = []

afterEach(() => {
  for (const file of tempFiles.splice(0)) {
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file)
    } catch {
      /* ignore */
    }
  }
})

function writeTempJson(data: unknown): string {
  const file = path.join(os.tmpdir(), `chatlab-pull-engine-test-${process.pid}-${tempFiles.length}.json`)
  fs.writeFileSync(file, JSON.stringify(data), 'utf-8')
  tempFiles.push(file)
  return file
}

async function withImmediateTimers<T>(fn: () => Promise<T>): Promise<T> {
  const originalSetTimeout = globalThis.setTimeout
  ;(globalThis as any).setTimeout = (callback: (...args: any[]) => void) => {
    callback()
    return 0
  }
  try {
    return await fn()
  } finally {
    globalThis.setTimeout = originalSetTimeout
  }
}

function createDataSource(): DataSource {
  return {
    id: 'ds_test',
    connectorId: 'builtin.http-pull',
    syncMode: 'scheduled',
    name: 'Test Source',
    baseUrl: 'http://example.test/api/v1',
    token: '',
    intervalMinutes: 10,
    pullLimit: 1000,
    enabled: true,
    createdAt: 1,
    sessions: [],
  }
}

function createSession(): ImportSession {
  return {
    id: 'is_test',
    name: 'Test Session',
    remoteSessionId: 'remote_session',
    targetSessionId: 'local_session',
    lastPullAt: 100,
    lastStatus: 'idle',
    lastError: '',
    lastNewMessages: 0,
  }
}

function createSessionWithId(id: string): ImportSession {
  return {
    ...createSession(),
    id,
    name: `Test Session ${id}`,
    remoteSessionId: `remote_${id}`,
    targetSessionId: `local_${id}`,
  }
}

function createFetchFailedError(code = 'ECONNREFUSED'): Error {
  const cause = Object.assign(new Error(`connect ${code} 127.0.0.1:5031`), {
    code,
    address: '127.0.0.1',
    port: 5031,
  })
  return Object.assign(new TypeError('fetch failed'), { cause })
}

function createEngine(options: {
  files: string[]
  importResult: Awaited<ReturnType<DataImporter['importFile']>>
  dataSource: DataSource
  fetchError?: Error
  fetchCalls?: string[]
  isImporting?: (sessionId: string | undefined) => boolean
  fetchParams?: FetchParams[]
  sessionUpdates?: Array<{ sessionId: string; updates: Partial<ImportSession> }>
  pullResults?: Array<{ status: 'success' | 'error'; detail: string }>
  logger?: SyncLogger
}): PullEngine {
  const files = [...options.files]
  const fetcher: HttpFetcher = {
    async fetchToTempFile(
      _baseUrl: string,
      _remoteSessionId: string,
      _token: string,
      params: FetchParams
    ): Promise<string> {
      options.fetchCalls?.push(_remoteSessionId)
      if (options.fetchError) throw options.fetchError
      options.fetchParams?.push({ ...params })
      const file = files.shift()
      if (!file) throw new Error('Unexpected retry fetch')
      return file
    },
  }
  const importer: DataImporter = {
    sessionExists: () => true,
    importFile: async () => options.importResult,
  }
  const notifier: SyncNotifier = {
    onSessionListChanged: () => {},
    onPullResult: (_sourceId, _sessionId, status, detail) => {
      options.pullResults?.push({ status, detail })
    },
  }
  const dsManager = {
    get: () => options.dataSource,
    updateSession: (_sourceId: string, sessionId: string, updates: Partial<ImportSession>) => {
      options.sessionUpdates?.push({ sessionId, updates })
    },
  }

  return new PullEngine({
    fetcher,
    importer,
    notifier,
    dsManager: dsManager as any,
    isImporting: options.isImporting,
    logger: options.logger,
  })
}

describe('PullEngine', () => {
  for (const phase of ['fetch', 'write']) {
    it('shutdown waits for the current HTTP ' + phase + ' without starting another page', async (t) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-pull-'))
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
      const dsManager = new DataSourceManager(dir)
      const ds = dsManager.add({ baseUrl: 'example.test', token: '', intervalMinutes: 5 })
      const [sub] = dsManager.addSessions(ds.id, [{ name: 'a', remoteSessionId: 'a' }])
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const pause = async () => {
        entered.resolve()
        await release.promise
      }
      const file = writeTempJson({ messages: [{ timestamp: 200 }], sync: { hasMore: true, nextSince: 200 } })
      let requests = 0
      const engine = new PullEngine({
        dsManager,
        fetcher: {
          async fetchToTempFile() {
            ++requests
            if (phase === 'fetch') await pause()
            return file
          },
        },
        importer: {
          sessionExists: () => false,
          async importFile() {
            if (phase === 'write') await pause()
            return { success: true, sessionId: 'bound', newMessageCount: 1 }
          },
        },
        notifier: { onSessionListChanged: () => {}, onPullResult: () => {} },
      })
      const pull = engine.triggerPull(ds.id, sub.id)
      await entered.promise
      let stopped = false
      const stopping = engine.stop().then(() => {
        stopped = true
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.equal(stopped, false)
      release.resolve()
      await stopping
      assert.equal((await pull).success, false)
      assert.equal((await engine.triggerPull(ds.id, sub.id)).success, false)
      assert.equal(requests, 1)
      assert.equal(fs.existsSync(file), false)
      const session = dsManager.get(ds.id)!.sessions[0]
      assert.equal(session.targetSessionId, phase === 'write' ? 'bound' : '')
      assert.equal(session.lastPullAt, 0)
    })
  }
  for (const phase of ['first', 'page', 'retry', 'resync']) {
    it('discards a late HTTP response during removal: ' + phase, async (t) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-pull-'))
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
      const dsManager = new DataSourceManager(dir)
      const ds = dsManager.add({ baseUrl: 'example.test', token: '', intervalMinutes: 5 })
      const [sub] = dsManager.addSessions(ds.id, [{ name: 'a', remoteSessionId: 'a' }])
      if (phase === 'resync') dsManager.updateSession(ds.id, sub.id, { targetSessionId: 'gone' })
      const waiting = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      let fetches = 0,
        writes = 0
      const finalFile = writeTempJson({ messages: [{ timestamp: 999 }], sync: { hasMore: false } })
      const engine = new PullEngine({
        dsManager,
        fetcher: {
          async fetchToTempFile() {
            if (++fetches === 1 && phase !== 'first') {
              if (phase === 'retry') return writeTempJson({ messages: [], sync: { hasMore: false } })
              return writeTempJson({ messages: [{ timestamp: 100 }], sync: { hasMore: true, nextSince: 100 } })
            }
            waiting.resolve()
            await release.promise
            return finalFile
          },
        },
        importer: {
          sessionExists: () => false,
          async importFile() {
            writes++
            return phase === 'resync'
              ? { success: false, needFullResync: true, newMessageCount: 0 }
              : { success: true, sessionId: 'bound', newMessageCount: 1 }
          },
        },
        notifier: {
          onSessionListChanged: () => assert.fail('stale notification'),
          onPullResult: () => assert.fail('stale result'),
        },
      })
      await withImmediateTimers(async () => {
        const task = engine.triggerPull(ds.id, sub.id)
        await waiting.promise
        const removing = engine.withPullsStopped(ds.id, sub.id, () =>
          dsManager.prepareSessionRemoval(ds.id, sub.id)?.commit()
        )
        release.resolve()
        await removing
        assert.equal((await task).success, false)
      })
      assert.equal(writes, phase === 'first' || phase === 'retry' ? 0 : 1)
      assert.equal(fs.existsSync(finalFile), false)
      assert.equal(dsManager.get(ds.id)?.sessions.length, 0)
    })
  }

  it('refuses removal during a first write and preserves the confirmed binding for the retry', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-write-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const dsManager = new DataSourceManager(dir)
    const ds = dsManager.add({ baseUrl: 'example.test', token: '', intervalMinutes: 5 })
    const [sub] = dsManager.addSessions(ds.id, [{ name: 'a', remoteSessionId: 'a' }])
    const writing = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const engine = new PullEngine({
      dsManager,
      fetcher: {
        async fetchToTempFile() {
          return writeTempJson({ messages: [{ timestamp: 200 }], sync: { hasMore: false } })
        },
      },
      importer: {
        sessionExists: () => false,
        async importFile() {
          writing.resolve()
          await finish.promise
          return { success: true, sessionId: 'bound', newMessageCount: 1 }
        },
      },
      notifier: { onSessionListChanged: () => undefined, onPullResult: () => undefined },
    })
    const pulling = engine.triggerPull(ds.id, sub.id)
    await writing.promise
    const remove = () => {
      const removal = dsManager.prepareSessionRemoval(ds.id, sub.id)
      removal?.commit()
      return removal
    }
    await assert.rejects(engine.withPullsStopped(ds.id, sub.id, remove), { statusCode: 409 })
    finish.resolve()
    await pulling
    const removed = await engine.withPullsStopped(ds.id, sub.id, async () => {
      assert.equal((await engine.triggerPull(ds.id, sub.id)).success, false)
      return remove()
    })
    assert.equal(removed?.targetSessionId, 'bound')
  })

  it('runs subscriptions added during a manual pull and cancels only the selected session', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatlab-pull-queue-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const dsManager = new DataSourceManager(root)
    const { id } = dsManager.addConnector({ connectorId: 'example.sample', accountKey: 'account', intervalMinutes: 1 })
    const engine = new PullEngine({
      dsManager,
      fetcher: { fetchToTempFile: async () => assert.fail('Unexpected HTTP request') },
      notifier: { onSessionListChanged: () => undefined, onPullResult: () => undefined },
      importer: { sessionExists: () => false, importFile: async () => assert.fail('Unexpected write') },
      connector: {
        isAvailable: () => true,
        async exportSession(_source, request, signal) {
          if (request.remoteSessionId === 'first') {
            await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
          }
          return { newMessageCount: 0, nextCursor: 'complete' }
        },
      },
    })
    const first = dsManager.addSessions(id, [{ name: 'First', remoteSessionId: 'first' }])
    const batch = engine.triggerAddedSessions(id, first)
    const next = dsManager.addSessions(id, [
      { name: 'Second', remoteSessionId: 'second' },
      { name: 'Third', remoteSessionId: 'third' },
    ])
    const added = engine.triggerAddedSessions(id, next)
    await engine.cancelConnectorPulls(id, next[0].id)
    await engine.cancelConnectorPulls(id, first[0].id)
    await Promise.all([batch, added])
    assert.deepEqual(
      dsManager.get(id)!.sessions.map((s) => s.cursor),
      [undefined, undefined, 'complete']
    )
  })

  it('replays an incomplete rebuild after local deletion and checkpoints empty increments without writing', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatlab-pull-rebuild-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const dsManager = new DataSourceManager(root)
    const ds = dsManager.addConnector({ connectorId: 'example.sample', accountKey: 'account', intervalMinutes: 1 })
    const [session] = dsManager.addSessions(ds.id, [{ name: 'Chat', remoteSessionId: 'group' }])
    dsManager.updateSession(ds.id, session.id, { lastPullAt: 100, targetSessionId: 'deleted', cursor: 'old' })
    const read = () => dsManager.get(ds.id)!.sessions[0]
    const imported = new Set<string>()
    let interrupted = true
    const pull = () =>
      new PullEngine({
        dsManager,
        fetcher: { fetchToTempFile: async () => assert.fail('Unexpected HTTP request') },
        notifier: { onSessionListChanged: () => undefined, onPullResult: () => undefined },
        importer: {
          sessionExists: () => imported.size > 0,
          importFile: async (file) => {
            if (file === 'part2' && interrupted) return { success: false, newMessageCount: 0 }
            const before = imported.size
            imported.add(file)
            return { success: true, newMessageCount: imported.size - before }
          },
        },
        connector: {
          isAvailable: () => true,
          async exportSession(_source, request, _signal, write) {
            if (request.mode === 'incremental') return { newMessageCount: 0, nextCursor: 'empty' }
            const newMessageCount = (await write('part1')) + (await write('part2'))
            return { newMessageCount, nextCursor: 'complete' }
          },
        },
      }).triggerPull(ds.id, session.id)

    assert.equal((await pull()).success, false)
    assert.deepEqual([...imported], ['part1'])
    assert.equal(read().lastPullAt, 100)
    interrupted = false
    assert.equal((await pull()).success, true)
    assert.deepEqual([...imported], ['part1', 'part2'])
    assert.equal(read().cursor, 'complete')
    assert.equal(read().lastNewMessages, 1)
    assert.equal((await pull()).success, true)
    assert.equal(read().cursor, 'empty')
    assert.equal(read().lastNewMessages, 0)
  })

  it('config write failure reports failure without advancing the cursor or leaving progress running', async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatlab-pull-config-'))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const manager = new DataSourceManager(root)
    const source = manager.add({ baseUrl: 'https://example.test', token: '', intervalMinutes: 1 })
    const [session] = manager.addSessions(source.id, [{ name: 'Chat', remoteSessionId: 'remote-1' }])
    manager.updateSession(source.id, session.id, { lastPullAt: 100, targetSessionId: 'local-1' })
    const file = path.join(root, 'data-sources.json')
    const original = fs.readFileSync(file, 'utf-8')
    const emptyPage = writeTempJson({})
    const results: string[] = []
    const engine = new PullEngine({
      dsManager: manager,
      fetcher: { fetchToTempFile: async () => emptyPage },
      importer: { sessionExists: () => true, importFile: async () => ({ success: true, newMessageCount: 0 }) },
      notifier: {
        onSessionListChanged: () => {},
        onPullResult: (_sourceId, _sessionId, status) => results.push(status),
      },
    })
    const writeFileSync = fs.writeFileSync
    let failNextWrite = true
    t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof fs.writeFileSync>) => {
      if (failNextWrite && typeof args[0] === 'string' && path.dirname(args[0]) === root) {
        failNextWrite = false
        throw Object.assign(new Error('No space left on device'), { code: 'ENOSPC' })
      }
      return writeFileSync(...args)
    })

    await withImmediateTimers(async () => {
      await assert.rejects(engine.triggerPull(source.id, session.id), DataSourceConfigError)
      assert.deepEqual(engine.getProgress(), [])
    })
    assert.deepEqual(results, ['error'])
    assert.equal(fs.readFileSync(file, 'utf-8'), original)
    assert.equal(manager.get(source.id)?.sessions[0].lastPullAt, 100)
  })

  it('imports a small final page instead of treating it as empty', async () => {
    const session = createSession()
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const smallFinalPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 101, type: 0, content: 'hi' }],
      sync: { hasMore: false, nextSince: 101 },
    })
    let importCount = 0
    const engine = createEngine({
      files: [smallFinalPage],
      dataSource,
      importResult: {
        success: true,
        newMessageCount: 1,
        sessionId: session.targetSessionId,
      },
    })
    ;(engine as any).importer.importFile = async () => {
      importCount++
      return { success: true, newMessageCount: 1, sessionId: session.targetSessionId }
    }

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(result.newMessageCount, 1)
    assert.equal(importCount, 1)
  })

  it('does not skip pulls when a different local session is importing', async () => {
    const session = createSession()
    session.targetSessionId = 'local_session_b'
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const page = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 101, type: 0, content: 'hi' }],
      sync: { hasMore: false, nextSince: 101 },
    })
    const checkedSessionIds: Array<string | undefined> = []
    const engine = createEngine({
      files: [page],
      dataSource,
      isImporting: (sessionId) => {
        checkedSessionIds.push(sessionId)
        return sessionId === 'local_session_a'
      },
      importResult: {
        success: true,
        newMessageCount: 1,
        sessionId: session.targetSessionId,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(result.newMessageCount, 1)
    assert.deepEqual(checkedSessionIds, ['local_session_b'])
  })

  it('keeps the pull cursor stable when an import is deferred by another writer', async () => {
    const session = createSession()
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const page = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 101, type: 0, content: 'hi' }],
      sync: { hasMore: false, nextSince: 101 },
    })
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [page],
      dataSource,
      sessionUpdates,
      importResult: {
        success: false,
        newMessageCount: 0,
        error: 'error.import_in_progress',
        retryable: true,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, false)
    assert.equal(result.error, 'error.import_in_progress')
    assert.deepEqual(sessionUpdates, [])
  })

  it('keeps the pull cursor stable when a retry-page import is deferred', async () => {
    const session = createSession()
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const emptyInitialPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 100 },
    })
    const retryPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 101, type: 0, content: 'x'.repeat(1200) }],
      sync: { hasMore: false, nextSince: 101 },
    })
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [emptyInitialPage, retryPage],
      dataSource,
      sessionUpdates,
      importResult: {
        success: false,
        newMessageCount: 0,
        error: 'error.import_in_progress',
        retryable: true,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, false)
    assert.equal(result.error, 'error.import_in_progress')
    assert.deepEqual(sessionUpdates, [])
  })

  it('reports retry import failure instead of marking the pull successful', async () => {
    const session = createSession()
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const emptyInitialPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 100 },
    })
    const retryPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [
        {
          sender: 'u1',
          timestamp: 101,
          type: 0,
          content: 'x'.repeat(1200),
        },
      ],
      sync: { hasMore: false, nextSince: 101 },
    })
    const emptyTerminalPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 101 },
    })
    const emptyRetryPage1 = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 101 },
    })
    const emptyRetryPage2 = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 101 },
    })
    const emptyRetryPage3 = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 101 },
    })
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const pullResults: Array<{ status: 'success' | 'error'; detail: string }> = []
    const engine = createEngine({
      files: [emptyInitialPage, retryPage, emptyTerminalPage, emptyRetryPage1, emptyRetryPage2, emptyRetryPage3],
      dataSource,
      sessionUpdates,
      pullResults,
      importResult: {
        success: false,
        newMessageCount: 0,
        sessionId: session.targetSessionId,
        error: 'retry import failed',
      },
    })
    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, false)
    assert.equal(result.error, 'retry import failed')
    assert.equal(pullResults.at(-1)?.status, 'error')
    assert.equal(sessionUpdates.at(-1)?.updates.lastStatus, 'error')
  })

  it('continues pagination with nextOffset when nextSince is absent', async () => {
    const session = createSession()
    session.lastPullAt = 0
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const firstPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [
        { sender: 'u1', timestamp: 100, type: 0, content: 'page 1a' },
        { sender: 'u1', timestamp: 101, type: 0, content: 'page 1b' },
      ],
      sync: { hasMore: true, nextOffset: 2, watermark: 200 },
    })
    const secondPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 200, type: 0, content: 'page 2' }],
      sync: { hasMore: false, watermark: 200 },
    })
    const fetchParams: FetchParams[] = []
    const engine = createEngine({
      files: [firstPage, secondPage],
      dataSource,
      fetchParams,
      importResult: {
        success: true,
        newMessageCount: 1,
        sessionId: session.targetSessionId,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(fetchParams.length, 2)
    assert.equal(fetchParams[0]?.offset, undefined)
    assert.equal(fetchParams[1]?.offset, 2)
  })

  it('persists the imported message cursor with overlap instead of the wall clock', async () => {
    const session = createSession()
    session.lastPullAt = 0
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const page = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 2000, type: 0, content: 'latest imported message' }],
      sync: { hasMore: false, watermark: 999999 },
    })
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [page],
      dataSource,
      sessionUpdates,
      importResult: {
        success: true,
        newMessageCount: 1,
        sessionId: session.targetSessionId,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(sessionUpdates.at(-1)?.updates.lastPullAt, 1940)
  })

  it('persists terminal retry nextSince when it is newer than imported messages', async () => {
    const session = createSession()
    session.lastPullAt = 0
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const emptyInitialPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [],
      messages: [],
      sync: { hasMore: false, nextSince: 100 },
    })
    const terminalRetryPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 2000, type: 0, content: 'late retry message' }],
      sync: { hasMore: false, nextSince: 5000 },
    })
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [emptyInitialPage, terminalRetryPage],
      dataSource,
      sessionUpdates,
      importResult: {
        success: true,
        newMessageCount: 1,
        sessionId: session.targetSessionId,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(sessionUpdates.at(-1)?.updates.lastPullAt, 4940)
  })

  it('persists terminal retry nextSince from empty retry pages', async () => {
    const session = createSession()
    session.lastPullAt = 0
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const emptyPages = Array.from({ length: 4 }, () =>
      writeTempJson({
        chatlab: { version: '0.0.2', exportedAt: 100 },
        meta: { name: 'Test Session', platform: 'test', type: 'group' },
        members: [],
        messages: [],
        sync: { hasMore: false, nextSince: 5000 },
      })
    )
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: emptyPages,
      dataSource,
      sessionUpdates,
      importResult: {
        success: true,
        newMessageCount: 0,
        sessionId: session.targetSessionId,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(result.newMessageCount, 0)
    assert.equal(sessionUpdates.at(-1)?.updates.lastPullAt, 4940)
  })

  it('keeps the pull cursor stable when a successful pull returns no new cursor', async () => {
    const session = createSession()
    session.lastPullAt = 100
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const emptyPages = Array.from({ length: 4 }, () =>
      writeTempJson({
        chatlab: { version: '0.0.2', exportedAt: 100 },
        meta: { name: 'Test Session', platform: 'test', type: 'group' },
        members: [],
        messages: [],
        sync: { hasMore: false },
      })
    )
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: emptyPages,
      dataSource,
      sessionUpdates,
      importResult: {
        success: true,
        newMessageCount: 0,
        sessionId: session.targetSessionId,
      },
    })

    const result = await withImmediateTimers(() => engine.executePullSession(dataSource.id, dataSource, session))

    assert.equal(result.success, true)
    assert.equal(result.newMessageCount, 0)
    assert.equal(sessionUpdates.at(-1)?.updates.lastPullAt, 100)
  })

  it('stops the source pull after a network failure and marks remaining sessions failed', async () => {
    const dataSource = createDataSource()
    dataSource.sessions = ['a', 'b', 'c'].map(createSessionWithId)
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const pullResults: Array<{ status: 'success' | 'error'; detail: string }> = []
    const fetchCalls: string[] = []
    const warns: string[] = []
    const errors: Array<{ message: string; err?: unknown }> = []
    const engine = createEngine({
      files: [],
      dataSource,
      fetchError: createFetchFailedError(),
      fetchCalls,
      sessionUpdates,
      pullResults,
      logger: {
        info: () => {},
        warn: (message) => warns.push(message),
        error: (message, err) => errors.push({ message, err }),
      },
      importResult: {
        success: true,
        newMessageCount: 0,
      },
    })

    await engine.pullAllSessions(dataSource)

    assert.deepEqual(fetchCalls, ['remote_a'])
    assert.equal(warns.length, 1)
    assert.ok(!warns[0].includes('example.test'))
    assert.match(warns[0], /skipped 3 sessions/)
    assert.deepEqual(errors, [])
    assert.deepEqual(
      sessionUpdates.map((item) => [item.sessionId, item.updates.lastStatus, item.updates.lastError]),
      [
        ['a', 'error', 'ECONNREFUSED 127.0.0.1:5031'],
        ['b', 'error', 'ECONNREFUSED 127.0.0.1:5031'],
        ['c', 'error', 'ECONNREFUSED 127.0.0.1:5031'],
      ]
    )
    assert.deepEqual(
      pullResults.map((item) => [item.status, item.detail]),
      [
        ['error', 'ECONNREFUSED 127.0.0.1:5031'],
        ['error', 'ECONNREFUSED 127.0.0.1:5031'],
        ['error', 'ECONNREFUSED 127.0.0.1:5031'],
      ]
    )
  })

  it('suppresses repeated source unavailable logs during the cooldown window', async () => {
    const dataSource = createDataSource()
    dataSource.sessions = ['a', 'b'].map(createSessionWithId)
    const warns: string[] = []
    const engine = createEngine({
      files: [],
      dataSource,
      fetchError: createFetchFailedError(),
      logger: {
        info: () => {},
        warn: (message) => warns.push(message),
        error: () => {},
      },
      importResult: {
        success: true,
        newMessageCount: 0,
      },
    })

    await engine.pullAllSessions(dataSource)
    await engine.pullAllSessions(dataSource)

    assert.equal(warns.length, 1)
  })

  it('does not write the pull cursor when the fetch fails', async () => {
    const session = createSession()
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [],
      dataSource,
      fetchError: createFetchFailedError(),
      sessionUpdates,
      importResult: { success: true, newMessageCount: 0 },
    })

    const result = await engine.triggerPull(dataSource.id, session.id)

    assert.equal(result.success, false)
    const update = sessionUpdates.at(-1)
    assert.equal(update?.updates.lastStatus, 'error')
    assert.equal('lastPullAt' in (update?.updates ?? {}), false)
  })

  it('keeps cursors for sessions skipped because the source is unavailable', async () => {
    const dataSource = createDataSource()
    dataSource.sessions = ['a', 'b', 'c'].map(createSessionWithId)
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [],
      dataSource,
      fetchError: createFetchFailedError(),
      sessionUpdates,
      importResult: { success: true, newMessageCount: 0 },
    })

    await engine.pullAllSessions(dataSource)

    assert.deepEqual(
      sessionUpdates.map((item) => [item.sessionId, item.updates.lastStatus]),
      [
        ['a', 'error'],
        ['b', 'error'],
        ['c', 'error'],
      ]
    )
    // Failure updates are status-only: no cursor is written from a possibly stale snapshot.
    for (const item of sessionUpdates) {
      assert.equal('lastPullAt' in item.updates, false)
    }
  })

  it('does not overwrite a newer cursor when the source becomes unavailable', async () => {
    const dataSource = createDataSource()
    dataSource.sessions = ['a', 'b'].map(createSessionWithId)
    const stored = new Map(dataSource.sessions.map((session) => [session.id, { ...session }]))
    const updates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const dsManager = {
      get: () => dataSource,
      updateSession: (_sourceId: string, sessionId: string, patch: Partial<ImportSession>) => {
        updates.push({ sessionId, updates: patch })
        const current = stored.get(sessionId)
        if (current) stored.set(sessionId, { ...current, ...patch })
      },
    }
    // A concurrent pull already advanced session b's cursor on disk.
    stored.set('b', { ...stored.get('b')!, lastPullAt: 200 })
    const engine = new PullEngine({
      dsManager: dsManager as any,
      fetcher: {
        fetchToTempFile: async () => {
          throw createFetchFailedError()
        },
      },
      importer: { sessionExists: () => true, importFile: async () => ({ success: true, newMessageCount: 0 }) },
      notifier: { onSessionListChanged: () => {}, onPullResult: () => {} },
    })

    await engine.pullAllSessions(dataSource)

    assert.equal(stored.get('b')?.lastPullAt, 200)
    assert.equal(stored.get('b')?.lastStatus, 'error')
  })

  it('does not overwrite a newer cursor when an older overlapping pull fails', async () => {
    const session = createSessionWithId('a')
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const stored = new Map<string, ImportSession>([[session.id, { ...session }]])
    const updates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const dsManager = {
      get: () => dataSource,
      updateSession: (_sourceId: string, sessionId: string, patch: Partial<ImportSession>) => {
        updates.push({ sessionId, updates: patch })
        const current = stored.get(sessionId)
        if (current) stored.set(sessionId, { ...current, ...patch })
      },
    }
    const engine = new PullEngine({
      dsManager: dsManager as any,
      fetcher: {
        fetchToTempFile: async () => {
          // A concurrent session-specific pull completes first and advances the cursor.
          stored.set(session.id, { ...stored.get(session.id)!, lastPullAt: 200 })
          throw createFetchFailedError()
        },
      },
      importer: { sessionExists: () => true, importFile: async () => ({ success: true, newMessageCount: 0 }) },
      notifier: { onSessionListChanged: () => {}, onPullResult: () => {} },
    })

    await engine.pullAllSessions(dataSource)

    assert.equal(stored.get(session.id)?.lastPullAt, 200)
    assert.equal(updates.at(-1)?.updates.lastStatus, 'error')
    assert.equal('lastPullAt' in (updates.at(-1)?.updates ?? {}), false)
  })

  it('persists the partial message count when a later page fails', async () => {
    const session = createSession()
    const dataSource = createDataSource()
    dataSource.sessions = [session]
    const firstPage = writeTempJson({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'test', type: 'group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', timestamp: 101, type: 0, content: 'hi' }],
      sync: { hasMore: true, nextSince: 101 },
    })
    const sessionUpdates: Array<{ sessionId: string; updates: Partial<ImportSession> }> = []
    const engine = createEngine({
      files: [firstPage],
      dataSource,
      sessionUpdates,
      importResult: { success: true, newMessageCount: 5 },
    })

    const result = await engine.triggerPull(dataSource.id, session.id)

    assert.equal(result.success, false)
    const update = sessionUpdates.at(-1)
    assert.equal(update?.updates.lastStatus, 'error')
    assert.equal(update?.updates.lastNewMessages, 5)
    assert.equal('lastPullAt' in (update?.updates ?? {}), false)
  })
})
