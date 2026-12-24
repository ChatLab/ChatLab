import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { registerAdapter } from '@/services/registry'
import type { DataAdapter } from '@/services'

function createMemoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => void values.set(key, value),
  }
}

function installMemoryStorage() {
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: createMemoryStorage() },
    sessionStorage: { configurable: true, value: createMemoryStorage() },
  })
}

test('strict startup session loading preserves the retry state and rethrows data errors', async (t) => {
  installMemoryStorage()
  const failure = new Error('catalog unavailable')
  registerAdapter('data', {
    getSessions: async () => Promise.reject(failure),
  } as unknown as DataAdapter)
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  t.mock.method(console, 'error', () => undefined)

  await assert.rejects(
    () => store.loadSessions({ throwOnError: true }),
    (error: unknown) => error === failure
  )
  assert.equal(store.isInitialized, false)
  assert.equal(store.loadState, 'error')
  assert.equal(store.loadError, 'catalog unavailable')

  registerAdapter('data', { getSessions: async () => [{ id: 'recovered' }] })
  await store.loadSessions({ throwOnError: true })
  assert.equal(store.isInitialized, true)
  assert.equal(store.loadState, 'ready')
  assert.equal(store.loadError, null)
  assert.equal(store.sessions[0].id, 'recovered')
})

test('ordinary session refresh remains initialized when data loading fails', async (t) => {
  installMemoryStorage()
  registerAdapter('data', {
    getSessions: async () => Promise.reject(new Error('refresh unavailable')),
  } as unknown as DataAdapter)
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  t.mock.method(console, 'error', () => undefined)

  await store.loadSessions()

  assert.equal(store.isInitialized, true)
  assert.equal(store.loadState, 'error')
})

test('session refreshes requested during an active load coalesce into one follow-up request', async () => {
  installMemoryStorage()
  let requestCount = 0
  let releaseRequest: (() => void) | undefined
  registerAdapter('data', {
    getSessions: async () => {
      const requestNumber = ++requestCount
      if (requestNumber === 1) {
        await new Promise<void>((resolve) => {
          releaseRequest = resolve
        })
      }
      return [{ id: requestNumber === 1 ? 'stale-session' : 'fresh-session' }]
    },
  } as unknown as DataAdapter)
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()

  const first = store.loadSessions()
  const second = store.loadSessions()
  const third = store.loadSessions()
  assert.equal(requestCount, 1)
  assert.equal(store.loadState, 'loading')

  releaseRequest?.()
  await Promise.all([first, second, third])
  assert.equal(requestCount, 2)
  assert.equal(store.loadState, 'ready')
  assert.deepEqual(
    store.sessions.map((session) => session.id),
    ['fresh-session']
  )
})

test('concurrent detail reads share one request, retry failures and never roll back newer catalog counts', async () => {
  installMemoryStorage()
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  const first = Promise.withResolvers<{ id: string; messageCount: number }>()
  const retry = Promise.withResolvers<{ id: string; messageCount: number }>()
  let reads = 0
  registerAdapter('data', {
    getSessions: async () => [{ id: 'one', messageCount: 8 }],
    getSession: () => (++reads === 1 ? first.promise : retry.promise),
  })
  const results = Promise.allSettled([store.loadSession('one'), store.loadSession('one')])
  first.reject(new Error('offline'))
  assert.deepEqual(
    (await results).map((r) => r.status),
    ['rejected', 'rejected']
  )
  assert.equal(reads, 1)
  const next = store.loadSession('one')
  await store.loadSessions()
  const concurrent = store.loadSession('one')
  retry.resolve({ id: 'one', messageCount: 5 })
  assert.equal((await next)?.messageCount, 8)
  assert.equal((await concurrent)?.messageCount, 8)
  assert.equal(store.sessions[0].messageCount, 8)
  assert.equal(reads, 2)
})

test('late snapshots keep successful renames and the owner selected for each affected chat', async (t) => {
  installMemoryStorage()
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  const chats = ['a', 'b'].map((id) => ({ id, name: id, ownerId: null, messageCount: 5 }))
  const detail = Promise.withResolvers<object>()
  const refresh = Promise.withResolvers<object[]>()
  let list = Promise.resolve<object[]>(chats.map((item) => ({ ...item })))
  registerAdapter('data', {
    getSessions: () => list,
    getSession: () => detail.promise,
    renameSession: async () => true,
    setOwnerAndApplyProfile: async () => ({
      ownerId: 'alice',
      updatedSessionIds: ['b'],
      updatedSessionOwnerIds: { b: 'bob' },
    }),
    updateSessionOwnerId: async () => true,
    excludeOwnerSession: async () => true,
  })
  await store.loadSessions()
  list = refresh.promise
  const loading = store.loadSessions()
  const pending = store.loadSession('b')
  await store.renameSession('b', 'Renamed')
  await store.setOwnerAndApplyProfile('a', 'alice')
  assert.deepEqual(
    store.sessions.map((item) => item.ownerId),
    ['alice', 'bob']
  )
  refresh.resolve(chats.map((item) => ({ ...item, messageCount: 8 })))
  await loading
  assert.equal(store.getSessionById('b')?.messageCount, 8)
  assert.equal(store.getSessionById('b')?.name, 'Renamed')
  await store.updateSessionOwnerId('a', null)
  await store.excludeOwnerSession('a')
  detail.resolve({ ...chats[1], messageCount: 8 })
  const result = await pending
  assert.equal(result?.ownerId, 'bob')
  assert.equal(result?.name, 'Renamed')
  assert.equal(store.sessions[0].ownerId, null)
  assert.equal(store.sessions[0].ownerExcluded, true)
  t.mock.method(console, 'error', () => undefined)
  list = Promise.reject(new Error('catalog unavailable'))
  await store.loadSessions()
  assert.equal(store.loadState, 'error')
  assert.deepEqual(
    store.sessions.map((item) => item.name),
    ['a', 'Renamed']
  )
})

test('deleting a session invalidates pending snapshots and a catalog removal cannot be undone by a late detail', async () => {
  installMemoryStorage()
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  const detail = Promise.withResolvers<void>()
  const staleCatalog = Promise.withResolvers<object[]>()
  const afterDelete = Promise.withResolvers<object[]>()
  const chats = [{ id: 'a' }, { id: 'b' }]
  const lists = [Promise.resolve(chats), staleCatalog.promise, afterDelete.promise, Promise.resolve([])]
  registerAdapter('data', {
    getSessions: () => lists.shift(),
    getSession: async (id: string) => {
      await detail.promise
      return { id }
    },
    deleteSession: async () => true,
  })
  await store.loadSessions()
  const refresh = store.loadSessions()
  const a = store.loadSession('a')
  const deleting = store.deleteSession('a')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(store.getSessionById('a'), null)
  staleCatalog.resolve(chats)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    store.sessions.map((item) => item.id),
    ['b']
  )
  afterDelete.resolve([{ id: 'b' }])
  await Promise.all([deleting, refresh])
  const b = store.loadSession('b')
  await store.loadSessions()
  detail.resolve()
  assert.deepEqual(await Promise.all([a, b]), [null, null])
  assert.equal(store.getSessionById('a'), null)
  assert.equal(store.getSessionById('b'), null)
  assert.deepEqual(store.sessions, [])
})

test('only deleting the source closes a record panel, preserving its contact or underlying chat', async () => {
  installMemoryStorage()
  setActivePinia(createPinia())
  const store = (await import('./session')).useSessionStore()
  const layout = (await import('./layout')).useLayoutStore()
  let ids = ['a', 'b', 'c']
  registerAdapter('data', {
    getSessions: async () => ids.map((id) => ({ id })),
    deleteSession: async (id: string) => {
      ids = ids.filter((item) => item !== id)
      return true
    },
  })
  await store.loadSessions()
  const selectedId = () => layout.chatRecordQuery?.sessionId
  layout.setSidePanelContext('a')
  layout.openChatRecords({ sessionId: 'b' })
  await store.deleteSession('c')
  assert.equal(selectedId(), 'b')
  await store.deleteSession('b')
  assert.equal(layout.chatRecordQuery, null)
  assert.equal(layout.sidePanelOpen, false)
  layout.toggleSidePanel()
  assert.equal(selectedId(), 'a')
  layout.setSidePanelContext(null)
  layout.openContactPanel()
  layout.openChatRecords({ sessionId: 'a' })
  ids = []
  await store.loadSessions()
  assert.equal(layout.chatRecordQuery, null)
  assert.equal(layout.sidePanelView, 'contact')
})
