import assert from 'node:assert/strict'
import { setImmediate as waitForImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import { registerAdapter } from '@/services/registry'
import type { DataAdapter, ImportAdapter, SessionIndexAdapter, ImportResult } from '@/services'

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
    setItem: (key, value) => values.set(key, value),
  }
}

test('path import returns its own navigation target without changing window selection or startup state', async () => {
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: createMemoryStorage() },
    sessionStorage: { configurable: true, value: createMemoryStorage() },
  })
  const oldSelection = JSON.stringify({ currentSessionId: 'previous' })
  sessionStorage.setItem('session', oldSelection)
  sessionStorage.setItem('startup', 'ready')
  registerAdapter('import', {
    importFile: async () => ({ success: true, sessionId: 'imported', importMode: 'incremental' }),
  } as unknown as ImportAdapter)
  registerAdapter('data', {
    getSessions: async () => [{ id: 'previous' }, { id: 'imported' }],
    tryApplyOwnerProfile: async () => ({ applied: false }),
  } as unknown as DataAdapter)
  localStorage.setItem('session', JSON.stringify({ filterType: 'private' }))
  const pinia = createPinia().use(piniaPluginPersistedstate)
  createApp({}).use(pinia)
  const { useSessionStore } = await import('./session')
  const store = useSessionStore(pinia)
  assert.equal(store.filterType, 'private')
  const { useImportStore } = await import('./import')
  const result = await useImportStore(pinia).importSingle({ path: 'sample.json' })
  await nextTick()
  assert.equal(result.sessionId, 'imported')
  assert.equal(result.importMode, 'incremental')
  assert.ok(store.getSessionDataVersion('imported') > 0)
  assert.equal(store.getSessionDataVersion('previous'), 0)
  assert.equal(sessionStorage.getItem('session'), oldSelection)
  assert.equal(sessionStorage.getItem('startup'), 'ready')
})

test('a completed upload cannot change the next import, and a failed release preserves the result', async () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: createMemoryStorage() })
  setActivePinia(createPinia())
  const { useImportStore } = await import('./import')
  const store = useImportStore()
  const failed = Promise.withResolvers<ImportResult>()
  const saved = Promise.withResolvers<ImportResult>()
  const released: string[] = []
  let late: Parameters<ImportAdapter['importFile']>[2]
  const writes: string[] = []
  registerAdapter('data', { getSessions: async () => [{ id: 'saved' }] })
  registerAdapter('import', {
    importFile: async (_file, options, progress) => {
      writes.push(String(options?.sourceId))
      late = progress
      return failed.promise
    },
    importPreparedChat: async (id, chat, progress) => {
      writes.push(id + ':' + chat)
      progress?.({ stage: 'saving', progress: 70 })
      return saved.promise
    },
    releaseImportSource: async (id) => {
      released.push(id)
      throw Error('offline')
    },
  } satisfies Partial<ImportAdapter>)
  const pending = store.importSingle({ file: new File(['{}'], 'a.json'), sourceId: 'upload', formatId: 'chatlab' })
  assert.equal((await store.importSingle({ file: 'duplicate' })).success, false)
  failed.resolve({ success: false, error: 'error.unrecognized_format' })
  assert.equal((await pending).error, 'error.unrecognized_format')
  const next = store.importSingle({ sourceId: 'archive', chatId: 'chat' })
  late?.({ stage: 'parsing', progress: 1 })
  assert.deepEqual(store.importProgress, { stage: 'saving', progress: 70 })
  saved.resolve({ success: true, sessionId: 'saved' })
  assert.equal((await next).sessionId, 'saved')
  assert.deepEqual(writes, ['upload', 'archive:chat'])
  assert.deepEqual(released, ['upload', 'archive'])
  assert.equal(store.isBusy, false)
  assert.equal(store.importProgress, null)
})

test('batch import accepts browser File objects and processes them serially', async () => {
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: createMemoryStorage() },
    sessionStorage: { configurable: true, value: createMemoryStorage() },
  })

  const importCalls: File[] = []
  let activeImports = 0
  let maxActiveImports = 0

  registerAdapter('import', {
    async importFile(source: File | string) {
      assert.ok(source instanceof File)
      importCalls.push(source)
      activeImports++
      maxActiveImports = Math.max(maxActiveImports, activeImports)
      await waitForImmediate()
      activeImports--
      return {
        success: true,
        sessionId: `session-${importCalls.length}`,
        importMode: 'incremental' as const,
        newMessageCount: 1,
        duplicateCount: 0,
      }
    },
  } as unknown as ImportAdapter)
  registerAdapter('data', {
    getSessions: async () => [],
    tryApplyOwnerProfile: async () => ({ applied: false }),
  } as unknown as DataAdapter)
  registerAdapter('session-index', {
    generate: async () => undefined,
  } as unknown as SessionIndexAdapter)

  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  const files = [new File(['a'], 'first.json'), new File(['b'], 'second.jsonl')]

  const result = await store.importFiles(files)

  assert.deepEqual(
    importCalls.map((file) => file.name),
    ['first.json', 'second.jsonl']
  )
  assert.equal(maxActiveImports, 1)
  assert.equal(result.success, 2)
  assert.equal(result.failed, 0)
  assert.deepEqual(
    result.files.map((file) => ({ name: file.name, status: file.status })),
    [
      { name: 'first.json', status: 'success' },
      { name: 'second.jsonl', status: 'success' },
    ]
  )
})

test('batch import delegates scheduling and cancellation to a capable backend adapter', async () => {
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: createMemoryStorage() },
    sessionStorage: { configurable: true, value: createMemoryStorage() },
  })

  let cancelCalls = 0
  let receivedFiles: Array<File | string> = []
  registerAdapter('import', {
    async importFile() {
      throw new Error('single-file fallback should not run')
    },
    async importBatch(items, options, onProgress) {
      assert.equal(options?.sessionGapThreshold, 3600)
      receivedFiles = items.map((item) => item.file)
      onProgress?.({ index: 0, event: 'start' })
      assert.deepEqual(
        store.batchFiles.map((file) => file.status),
        ['importing', 'pending']
      )
      store.cancelBatchImport()
      const first = {
        id: items[0].id,
        status: 'success' as const,
        result: { success: true, sessionId: 'session-1', importMode: 'created' as const },
      }
      onProgress?.({ index: 0, event: 'complete', result: first })
      return [first, { id: items[1].id, status: 'cancelled' as const }]
    },
    cancelActiveImport() {
      cancelCalls++
    },
  } as unknown as ImportAdapter)
  registerAdapter('data', {
    getSessions: async () => [],
    tryApplyOwnerProfile: async () => ({ applied: false }),
  } as unknown as DataAdapter)

  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  const { useSettingsStore } = await import('./settings')
  useSettingsStore().setUiConfig('session_gap_threshold', 3600)
  const files = [new File(['a'], 'first.json'), new File(['b'], 'second.json')]
  const result = await store.importFiles(files)

  assert.deepEqual(
    receivedFiles.map((file) => (file as File).name),
    ['first.json', 'second.json']
  )
  assert.equal(result.success, 1)
  assert.equal(result.cancelled, 1)
  assert.deepEqual(
    result.files.map((file) => file.status),
    ['success', 'cancelled']
  )
  assert.equal(cancelCalls, 1)
})

test('final batch results remove provisional session links and apply identity only to confirmed sessions', async () => {
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: createMemoryStorage() },
    sessionStorage: { configurable: true, value: createMemoryStorage() },
  })
  const applied: string[] = []
  const sessions = [{ id: 'kept', name: 'Kept' }]
  registerAdapter('data', {
    getSessions: async () => sessions,
    tryApplyOwnerProfile: async (id: string) => {
      applied.push(id)
      return { applied: false }
    },
  } as unknown as DataAdapter)
  setActivePinia(createPinia())
  const { useSessionStore } = await import('./session')
  const store = useSessionStore()
  registerAdapter('import', {
    async importBatch(items, _options, onProgress) {
      const first = {
        id: items[0].id,
        status: 'success' as const,
        result: {
          success: true,
          sessionId: 'removed',
          importMode: 'created' as const,
          newMessageCount: 8,
          duplicateCount: 1,
        },
      }
      onProgress?.({ index: 0, event: 'complete', result: first })
      assert.equal(store.batchFiles[0].status, 'success')
      assert.deepEqual(applied, [])
      return [
        { id: first.id, status: 'failed' as const, error: 'gate failed' },
        { id: items[1].id, status: 'success' as const, result: { success: true, sessionId: 'kept' } },
      ]
    },
  } as ImportAdapter)
  const result = await store.importFiles(['first.json', 'second.json'])
  assert.equal(result.success, 1)
  assert.equal(result.failed, 1)
  assert.deepEqual(result.files[0], { name: 'first.json', path: 'first.json', status: 'failed', error: 'gate failed' })
  assert.deepEqual(applied, ['kept'])
  assert.equal(store.sessions[0]?.id, 'kept')
  assert.ok(store.getSessionDataVersion('kept') > 0)
  assert.equal(store.getSessionDataVersion('removed'), 0)
})
