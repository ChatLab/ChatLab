import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { registerAdapter } from '@/services/registry'
import type { DataSource } from './apiServer'
import { createSyncResultPoller, getSyncWrites } from './syncResultPolling'

function createDataSource(overrides: Partial<DataSource['sessions'][number]> = {}): DataSource {
  return {
    id: 'source-1',
    name: 'Source',
    baseUrl: 'https://example.com',
    token: '',
    intervalMinutes: 60,
    pullLimit: 1000,
    enabled: true,
    createdAt: 1,
    sessions: [
      {
        id: 'subscription-1',
        name: 'Chat',
        remoteSessionId: 'remote-1',
        targetSessionId: '',
        lastPullAt: 0,
        lastStatus: 'idle',
        lastError: '',
        lastNewMessages: 0,
        ...overrides,
      },
    ],
  }
}

test('only new results after baseline update subscriptions, and error details alone do not imply a write', async () => {
  const session = createDataSource({
    targetSessionId: 'local',
    lastPullAt: 100,
    lastStatus: 'error',
    lastError: 'offline',
    lastNewMessages: 2,
  }).sessions[0]
  const results: Array<{ error: string; targets: string[] }> = []
  const poller = createSyncResultPoller({
    loadDataSources: async () => [createDataSource(session)],
    onResult: (changes) => {
      results.push({ error: changes[0].session.lastError, targets: getSyncWrites(changes).targets })
    },
    schedule: () => 1,
    cancelSchedule: () => {},
  })
  await poller.ensureBaseline()
  await poller.check()
  assert.deepEqual(results, [])
  session.lastError = 'timeout'
  await poller.check()
  session.lastNewMessages = 3
  await poller.check()
  assert.deepEqual(results, [
    { error: 'timeout', targets: [] },
    { error: 'timeout', targets: ['local'] },
  ])
  poller.stop()
})

test('failed reads keep the last baseline and stopping ignores a pending response', async () => {
  const late = Promise.withResolvers<DataSource[]>()
  const writes: string[][] = []
  let load = async () => [createDataSource()]
  const poller = createSyncResultPoller({
    loadDataSources: () => load(),
    onResult: (changes) => {
      writes.push(getSyncWrites(changes).targets)
    },
    schedule: () => 1,
    cancelSchedule: () => {},
  })
  await settle()
  load = async () => {
    throw Error('offline')
  }
  await poller.check()
  load = async () => [createDataSource({ lastStatus: 'success', targetSessionId: 'local', lastNewMessages: 4 })]
  await poller.check()
  load = () => late.promise
  const pending = poller.check()
  poller.stop()
  late.resolve([createDataSource({ lastStatus: 'success', targetSessionId: 'other', lastNewMessages: 8 })])
  await pending
  assert.deepEqual(writes, [['local']])
})

async function setupSync(t: test.TestContext, handle: (path: string) => Promise<Response>) {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
  setActivePinia(createPinia())
  const { useApiServerStore } = await import('./apiServer')
  const { useSessionStore } = await import('./session')
  t.mock.timers.enable({ apis: ['setInterval'] })
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    handle(new URL(url, 'http://localhost').href.split('/automation/')[1])
  )
  const store = useApiServerStore()
  const sessions = useSessionStore()
  t.after(() => store.$dispose())
  store.listenPullResult()
  await settle()
  return { store, sessions }
}

test('a manual pull after failed startup reads recovers the target without replaying other sources', async (t) => {
  const source = createDataSource()
  const other = {
    ...createDataSource({ lastStatus: 'success', targetSessionId: 'other', lastNewMessages: 10 }),
    id: 'another-source',
  }
  let written = false
  const indexes: string[] = []
  registerAdapter('data', {
    getSessions: async () => [
      { id: 'new', messageCount: 9 },
      { id: 'other', messageCount: 10 },
    ],
  })
  registerAdapter('session-index', { generateIncremental: async (id: string) => indexes.push(id) })
  const { store, sessions } = await setupSync(t, async (path) => {
    if (path === 'data-sources') return Response.json([source, other])
    if (path === 'data-sources?kind=all') {
      if (!written) throw Error('temporary read failure')
      return Response.json([source, other])
    }
    if (path.endsWith('/pull')) {
      written = true
      Object.assign(source.sessions[0], { lastStatus: 'success', targetSessionId: 'new', lastNewMessages: 9 })
      return Response.json({ success: true })
    }
    throw Error(path)
  })
  await store.fetchDataSources()
  assert.ok((await store.triggerPull(source.id, source.sessions[0].id)).success)
  assert.equal(sessions.getSessionById('new')?.messageCount, 9)
  assert.ok(sessions.getSessionDataVersion('new') > 0)
  assert.equal(sessions.getSessionDataVersion('other'), 0)
  assert.deepEqual(indexes, ['new'])
})

test('manual and background checks apply all local targets once, including partial and connector writes', async (t) => {
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const http = createDataSource()
  const connector = { ...createDataSource(), id: 'connector' }
  const source = http.sessions[0]
  const other = connector.sessions[0]
  http.sessions.push(
    { ...source, id: 'duplicate' },
    { ...source, id: 'stable', targetSessionId: 'c', lastStatus: 'success', lastNewMessages: 7 }
  )
  const indexes: string[] = []
  let count = 1
  registerAdapter('data', { getSessions: async () => ['a', 'b', 'c', 'd'].map((id) => ({ id, messageCount: count })) })
  registerAdapter('session-index', {
    generateIncremental: async (id: string) => {
      indexes.push(id)
      if (id === 'a') {
        started.resolve()
        await release.promise
      }
    },
  })
  const { store, sessions } = await setupSync(t, async (path) => {
    if (path === 'data-sources?kind=all') return Response.json([http, connector])
    if (path === 'data-sources') return Response.json([http])
    if (path.endsWith('/pull-all')) return Response.json({ success: false })
    throw Error(path)
  })
  count = 3
  Object.assign(source, { lastPullAt: 1, lastStatus: 'error', lastNewMessages: 2, targetSessionId: 'a' })
  Object.assign(http.sessions[1], source, { id: 'duplicate' })
  Object.assign(other, { lastStatus: 'success', lastNewMessages: 1, targetSessionId: 'b' })
  Object.assign(http.sessions[2], { lastStatus: 'error', lastError: 'offline' })
  t.mock.timers.tick(5000)
  await started.promise
  const manual = store.triggerPullAll(http.id)
  await settle()
  count = 4
  Object.assign(other, { lastPullAt: 2, targetSessionId: 'd' })
  release.resolve()
  assert.equal((await manual).success, false)
  await store.checkPullResults()
  assert.deepEqual(indexes, ['a', 'b', 'd'])
  assert.equal(sessions.getSessionById('d')?.messageCount, 4)
  assert.ok(sessions.getSessionDataVersion('a') > 0)
  assert.equal(sessions.getSessionDataVersion('a'), sessions.getSessionDataVersion('b'))
  assert.equal(sessions.getSessionDataVersion('c'), 0)
  assert.ok(sessions.getSessionDataVersion('d') > sessions.getSessionDataVersion('b'))
  source.lastError = 'timeout'
  await store.checkPullResults()
  assert.equal(store.dataSources[0].sessions[0].lastError, 'timeout')
  assert.equal(sessions.getSessionDataVersion('c'), 0)
  Object.assign(source, { targetSessionId: '', lastNewMessages: 3 })
  await store.checkPullResults()
  assert.ok(sessions.getSessionDataVersion('c') > 0)
  assert.deepEqual(indexes, ['a', 'b', 'd'])
})

test('concurrent pulls and new subscriptions share progress and discard late updates after completion', async (t) => {
  const single = Promise.withResolvers<Response>()
  const batch = Promise.withResolvers<Response>()
  const late = Promise.withResolvers<Response>()
  const a = createDataSource({ id: 'a' })
  const b = { ...createDataSource({ id: 'b' }), id: 'source-2' }
  const added = { ...a.sessions[0], id: 'added' }
  let requests = 0
  const progress = () =>
    Response.json(['a', 'b', 'added'].map((sessionId) => ({ sessionId, current: requests, pages: 1, done: false })))
  const { store } = await setupSync(t, async (path) => {
    if (path.startsWith('data-sources?') || path === 'data-sources') return Response.json([a, b])
    if (path.endsWith('/sessions')) {
      a.sessions.push(added)
      return Response.json([added])
    }
    if (path.endsWith('/pull')) return single.promise
    if (path.endsWith('/pull-all')) return batch.promise
    if (path === 'sync-progress') return ++requests === 2 ? late.promise : progress()
    throw Error(path)
  })
  await store.fetchDataSources()
  const one = store.triggerPull(a.id, 'a')
  const all = store.triggerPullAll(b.id)
  await store.addImportSessions(a.id, [{ remoteSessionId: 'remote', name: 'Added' }])
  t.mock.timers.tick(3000)
  await settle()
  assert.deepEqual([...store.syncProgress.keys()].sort(), ['a', 'added', 'b'])
  assert.equal(requests, 1)
  t.mock.timers.tick(3000)
  await settle()
  single.resolve(Response.json({ success: true }))
  await one
  assert.equal(store.pullingIds.has('a'), false)
  assert.equal(store.syncProgress.has('a'), false)
  assert.ok(store.pullingIds.has('b') && store.pullingIds.has('added'))
  added.lastStatus = 'success'
  t.mock.timers.tick(4000)
  await settle()
  assert.equal(requests, 2)
  late.resolve(progress())
  await settle()
  assert.deepEqual([...store.syncProgress.keys()], ['b'])
  assert.equal(store.syncProgress.get('b')?.current, 2)
  batch.resolve(Response.json({ success: true }))
  await all
  t.mock.timers.tick(6000)
  await settle()
  assert.equal(store.pullingIds.size, 0)
  assert.equal(store.syncProgress.size, 0)
  assert.equal(requests, 2)
  added.lastStatus = 'error'
  added.lastError = 'background failure'
  t.mock.timers.tick(5000)
  await settle()
  assert.equal(store.dataSources[0].sessions[1].lastError, 'background failure')
  assert.equal(requests, 2)
})

test('failed unsubscription stays retryable and a partial deletion refreshes both lists', async (t) => {
  const source = createDataSource({ targetSessionId: 'local' })
  let removed = false
  registerAdapter('data', { getSessions: async () => (removed ? [] : [{ id: 'local', messageCount: 1 }]) })
  const { store, sessions } = await setupSync(t, async (path) => {
    if (path.includes('/sessions/')) {
      if (!removed) return Response.json({ error: 'Session busy' }, { status: 409 })
      return Response.json({ success: false, partial: true, error: 'Cleanup failed' }, { status: 500 })
    }
    return Response.json([removed ? { ...source, sessions: [] } : source])
  })
  await Promise.all([store.fetchDataSources(), sessions.loadSessions()])
  const remove = () => store.removeImportSession(source.id, source.sessions[0].id, true)
  assert.equal(await remove(), 'busy')
  assert.equal(store.dataSources[0].sessions.length, 1)
  assert.ok(sessions.getSessionById('local'))
  removed = true
  assert.equal(await remove(), 'partial')
  assert.equal(store.dataSources[0].sessions.length, 0)
  assert.ok(!sessions.getSessionById('local'))
})
