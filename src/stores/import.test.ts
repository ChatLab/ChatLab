import assert from 'node:assert/strict'
import { setImmediate as waitForImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'
import { FetchMergeAdapter } from '@/services/merge/fetch'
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
  const { useImportStore } = await import('./import')
  const store = useImportStore()
  const files = [new File(['a'], 'first.json'), new File(['b'], 'second.jsonl')]

  const result = await store.importBatch({ files })
  assert.ok(result)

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
  const { useImportStore } = await import('./import')
  const store = useImportStore()
  const { useSettingsStore } = await import('./settings')
  useSettingsStore().setUiConfig('session_gap_threshold', 3600)
  const files = [new File(['a'], 'first.json'), new File(['b'], 'second.json')]
  const result = await store.importBatch({ files })
  assert.ok(result)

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
  const { useImportStore } = await import('./import')
  const store = useImportStore()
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
  const result = await store.importBatch({ files: ['first.json', 'second.json'] })
  assert.ok(result)
  const { useSessionStore } = await import('./session')
  const sessionStore = useSessionStore()
  assert.equal(result.success, 1)
  assert.equal(result.failed, 1)
  assert.deepEqual(result.files[0], { name: 'first.json', path: 'first.json', status: 'failed', error: 'gate failed' })
  assert.deepEqual(applied, ['kept'])
  assert.equal(sessionStore.sessions[0]?.id, 'kept')
  assert.ok(sessionStore.getSessionDataVersion('kept') > 0)
  assert.equal(sessionStore.getSessionDataVersion('removed'), 0)
})

const chats = ['a', 'b', 'c'].map((name, index) => ({ name, chatId: 'chat-' + name, index }))

async function createImportStore(service: Partial<ImportAdapter>) {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: createMemoryStorage() })
  setActivePinia(createPinia())
  registerAdapter('import', service)
  registerAdapter('data', {
    getSessions: async () => [{ id: 'one' }, { id: 'other' }],
    tryApplyOwnerProfile: async () => ({ applied: false }),
  })
  const { useImportStore } = await import('./import')
  return useImportStore()
}

for (const mode of ['Telegram', 'archive', 'browser'] as const) {
  test(mode + ' cancellation during the first write keeps its success and skips both remaining items', async () => {
    const started: string[] = []
    const saved = Promise.withResolvers<ImportResult>()
    const released: string[] = []
    let aborts = 0
    const store = await createImportStore({
      importFile: async (file, options) => {
        started.push(typeof file === 'string' ? String(options?.chatIndex) : file.name)
        return saved.promise
      },
      importPreparedChat: async (_id, chat) => {
        started.push(chat)
        return saved.promise
      },
      cancelActiveImport: () => {
        aborts++
      },
      releaseImportSource: async (id) => {
        released.push(id)
      },
    })
    const pending =
      mode === 'Telegram'
        ? store.importBatch({ file: 'all.json', chats })
        : mode === 'archive'
          ? store.importBatch({ sourceId: 'source', chats })
          : store.importBatch({ files: chats.map((chat) => new File([], chat.name)) })
    await store.importBatch({ files: ['duplicate'] })
    store.cancelBatchImport()
    store.cancelBatchImport()
    assert.ok(store.isBusy && store.batchImportCancelled)
    assert.equal(store.batchImportResult, null)
    assert.deepEqual(released, [])
    saved.resolve({ success: true, sessionId: 'one', newMessageCount: 5 })
    const result = await pending
    assert.deepEqual(started, [mode === 'Telegram' ? '0' : mode === 'archive' ? 'chat-a' : 'a'])
    assert.equal(aborts, mode === 'browser' ? 1 : 0)
    assert.deepEqual(released, mode === 'archive' ? ['source'] : [])
    assert.deepEqual(
      result?.files.map((item) => item.status),
      ['success', 'cancelled', 'cancelled']
    )
    assert.equal(result?.files[0].sessionId, 'one')
    assert.equal(result?.cancelled, 2)
    assert.equal(store.isBusy, false)
  })
}

test('a prepared batch continues past failures and retains confirmed metadata when cleanup fails', async () => {
  const reads: string[] = []
  const released: string[] = []
  const store = await createImportStore({
    importPreparedChat: async (id, chat) => {
      reads.push(id + ':' + chat)
      if (chat === 'chat-b') throw Error('bad file')
      return {
        success: true,
        sessionId: chat,
        importMode: 'incremental',
        matchedBy: 'stable-id',
        newMessageCount: 2,
        duplicateCount: 5,
      }
    },
    releaseImportSource: async (id) => {
      released.push(id)
      throw Error('cleanup failed')
    },
  })
  const result = await store.importBatch({ sourceId: 'source', chats })
  assert.deepEqual(reads, ['source:chat-a', 'source:chat-b', 'source:chat-c'])
  assert.deepEqual(released, ['source'])
  assert.equal(result?.success, 2)
  assert.equal(result?.failed, 1)
  assert.equal(result?.files[0].matchedBy, 'stable-id')
  assert.equal(result?.files[2].newMessageCount, 2)
  assert.equal(result?.files[2].duplicateCount, 5)
  assert.equal(store.isBusy, false)
})

test('loss of final confirmation invalidates open views without exposing provisional links or retrying writes', async () => {
  const writes: string[] = []
  const store = await createImportStore({
    importBatch: async (items, _opts, progress) => {
      writes.push(...items.map((item) => item.id))
      progress?.({
        event: 'complete',
        index: 0,
        result: { id: items[0].id, status: 'success', result: { success: true, sessionId: 'tentative' } },
      })
      throw Error('connection lost')
    },
  })
  const result = await store.importBatch({ files: ['a', 'b'] })
  assert.deepEqual(writes, ['0', '1'])
  assert.ok(result?.files.every((file) => file.error === 'error.import_result_unconfirmed' && !file.sessionId))
  const { useSessionStore } = await import('./session')
  assert.ok(useSessionStore().getSessionDataVersion('other') > 0)
  assert.equal(store.isBusy, false)
})

test('a merge settles once, keeps its result for navigation and cleans up only its own failed parses', async (t) => {
  const store = await createImportStore({})
  const { useSessionStore } = await import('./session')
  const sessions = useSessionStore()
  const cached = new Set(['other client'])
  const pending = Promise.withResolvers<void>()
  const outputs: string[] = []
  const paths = ['first.json', 'second.json']
  let failed = true
  let failExecute = false
  registerAdapter('merge', new FetchMergeAdapter('electron'))
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const request = JSON.parse(String(options.body))
    if (url === '/_web/merge/parse') {
      const path = request.filePath
      if (failed && path === paths[1]) throw Error('invalid file')
      const handle = 'preview-' + path
      cached.add(handle)
      return Response.json({
        handle,
        name: path === paths[0] ? 'Example' : 'Other',
        messageCount: 2,
        memberCount: 1,
        format: 'json',
        platform: 'example',
      })
    }
    if (url === '/_web/merge/execute') {
      if (failExecute) throw new Error('Could not save')
      outputs.push(request.outputName)
      assert.deepEqual(
        request.handles,
        paths.map((path) => 'preview-' + path)
      )
      assert.equal(request.andImport, true)
      await pending.promise
      for (const handle of request.handles) cached.delete(handle)
      return Response.json({ success: true, sessionId: 'one' })
    }
    if (url === '/_web/merge/clear') {
      cached.delete(request.handle)
      return Response.json({ success: true })
    }
    throw Error('Unexpected merge request: ' + url)
  })
  await store.mergeImportFiles(paths)
  assert.equal(store.isBusy, false)
  assert.equal(store.merge?.result?.success, false)
  assert.deepEqual([...cached], ['other client'])
  assert.equal(sessions.getSessionDataVersion('one'), 0)
  store.clearMergeImportResult()
  failed = false
  const saving = store.mergeImportFiles(paths)
  await waitForImmediate()
  assert.equal(store.merge?.stage, 'merging')
  store.clearMergeImportResult()
  assert.ok(store.isBusy)
  await store.mergeImportFiles(paths)
  assert.equal((await store.importSingle({ path: 'duplicate' })).success, false)
  pending.resolve()
  assert.deepEqual(await saving, { success: true, sessionId: 'one' })
  assert.equal(store.isBusy, false)
  assert.deepEqual(store.merge?.result, { success: true, sessionId: 'one' })
  const version = sessions.getSessionDataVersion('one')
  assert.ok(version > 0)
  assert.equal(sessions.getSessionDataVersion('other'), 0)
  store.clearMergeImportResult()
  assert.equal(store.merge, null)
  assert.equal(sessions.getSessionDataVersion('one'), version)
  assert.deepEqual(outputs, ['Example'])
  assert.deepEqual([...cached], ['other client'])

  failExecute = true
  const failure = await store.mergeImportFiles(paths)
  assert.equal(store.isBusy, false)
  assert.deepEqual(failure, { success: false, error: 'Could not save' })
  assert.ok(sessions.getSessionDataVersion('other') > 0)
  assert.deepEqual([...cached], ['other client'])
  store.clearMergeImportResult()
  assert.equal(store.merge, null)
})

test('an incremental write keeps its original target and upload after another preview opens', async () => {
  const { createImportSelection } = await import('@/components/import/preparedImportFlow')
  const saved = Promise.withResolvers<{ success: boolean; newMessageCount: number }>()
  const writes: Array<[string, string | undefined]> = []
  const released: string[] = []
  const release = async (id: string) => {
    released.push(id)
    if (id === 'first') throw new Error('Cleanup unavailable')
  }
  const store = await createImportStore({
    incrementalImport: async (target, _file, _progress, sourceId) => {
      writes.push([target, sourceId])
      return sourceId === 'first'
        ? saved.promise
        : { success: false, newMessageCount: 0, error: 'error.import_source_expired' }
    },
    releaseImportSource: release,
  })
  const { useSessionStore } = await import('./session')
  const sessions = useSessionStore()
  const selection = createImportSelection(release)
  const file = new File(['{}'], 'incremental.json')
  selection.start().keep('first')
  const saving = store.importIncremental('one', file, selection.take())
  selection.start().keep('second')
  assert.deepEqual(released, [])
  assert.equal(store.isBusy, false)
  saved.resolve({ success: true, newMessageCount: 3 })
  assert.deepEqual(await saving, { success: true, newMessageCount: 3 })
  assert.ok(sessions.getSessionDataVersion('one') > 0)
  assert.equal(sessions.getSessionDataVersion('other'), 0)
  assert.deepEqual(released, ['first'])

  const expired = await store.importIncremental('other', file, selection.take())
  assert.equal(expired.error, 'error.import_source_expired')
  assert.equal(sessions.getSessionDataVersion('other'), 0)
  assert.deepEqual(writes, [
    ['one', 'first'],
    ['other', 'second'],
  ])
  assert.deepEqual(released, ['first', 'second'])
})
