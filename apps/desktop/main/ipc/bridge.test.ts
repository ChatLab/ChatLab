import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import type { DesktopBridge } from '../../preload'
import { createDesktopIpc, isRendererEntry } from './bridge'

test('renderer trust follows the configured app entry across hash navigation', () => {
  const rendererHtmlPath = resolve('中文 名称', 'app.asar', 'out/renderer/index.html')
  const entry = { rendererHtmlPath }
  const file = pathToFileURL(rendererHtmlPath)
  assert.equal(isRendererEntry(file.href + '#/sessions/a', entry), true)
  for (const url of [
    new URL('other.html', file).href,
    file.href + '?outside',
    'about:blank',
    'https://localhost:13100/',
    'not a URL',
  ]) {
    assert.equal(isRendererEntry(url, entry), false)
  }
  const dev = { rendererHtmlPath, devUrl: 'http://localhost:13100' }
  assert.equal(isRendererEntry(dev.devUrl + '/#/home', dev), true)
  for (const url of [file.href, dev.devUrl + '/outside', dev.devUrl + '1/', 'http://127.0.0.1:13100/'])
    assert.equal(isRendererEntry(url, dev), false)
})

test('desktop bridge scopes credentials, window commands and import events to the original page', async (t) => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const main = Object.assign(new EventEmitter(), {
    handle: (key: string, fn: (...args: unknown[]) => unknown) => handlers.set(key, fn),
  })
  const page = new EventEmitter()
  const frame = {
    isDestroyed: () => false,
    detached: false,
    url: 'http://localhost:13100/#/home',
    send: (channel: string, ...args: unknown[]) => page.emit(channel, {}, ...args),
  }
  const contents = { isDestroyed: () => false, mainFrame: frame }
  let destroyed = false,
    closes = 0,
    quits = 0
  const win = { isDestroyed: () => destroyed, webContents: contents, close: () => closes++ }
  const event = { sender: contents, senderFrame: frame }
  const ipc = createDesktopIpc(main as never, () => win as never, {
    devUrl: 'http://localhost:13100',
    rendererHtmlPath: '',
  })
  const api = {} as DesktopBridge
  const renderer = Object.assign(page, {
    invoke: async (key: string, ...args: unknown[]) => handlers.get(key)!(event, ...args),
    send: (key: string, ...args: unknown[]) => {
      main.emit(key, event, ...args)
    },
  })
  const entry = { baseUrl: 'http://127.0.0.1:5555', token: 'synthetic' }
  const original = Object.getOwnPropertyDescriptor(process, 'contextIsolated')
  Object.defineProperty(process, 'contextIsolated', { configurable: true, value: true })
  t.after(() => {
    if (original) Object.defineProperty(process, 'contextIsolated', original)
    else Reflect.deleteProperty(process, 'contextIsolated')
  })
  await t.mock.module('electron', {
    namedExports: {
      contextBridge: {
        exposeInMainWorld: (key: keyof DesktopBridge, value: never) => {
          api[key] = value
        },
      },
      ipcRenderer: renderer,
      webUtils: { getPathForFile: (file: { path: string }) => file.path },
      app: { getVersion: () => '1.0.0' },
      dialog: {},
      clipboard: {},
      nativeTheme: {},
    },
  })
  await t.mock.module('@openchatlab/node-runtime', {
    namedExports: {
      appLogger: { error: () => undefined },
      importDemoSessions: async ({ onProgress }: { onProgress: (value: unknown) => void }) => {
        onProgress({ stage: 'importing', current: 1, total: 2 })
        return { success: false, error: 'private import failed' }
      },
    },
  })
  await t.mock.module('@openchatlab/http-routes', { namedExports: {} })
  await t.mock.module('../network/proxy', {
    namedExports: {
      saveProxyConfig: async () => {
        throw Error('read-only')
      },
      loadProxyConfig: () => ({ mode: 'off', url: '' }),
    },
  })
  await t.mock.module('../paths/locations', { namedExports: { ensureAppDirs: () => undefined } })
  await t.mock.module('../paths/data-dir-switch', {
    namedExports: { setCustomDataDir: (path: string | null) => ({ success: true, requiresRelaunch: !!path }) },
  })
  await t.mock.module('../runtime/compat', { namedExports: { getDesktopAppVersion: () => '1.0.0' } })
  await t.mock.module('../window/windows-tray', { namedExports: { destroyWindowsTray: () => undefined } })
  await t.mock.module('../update/manager', {
    namedExports: { manualCheckForUpdates: async () => ({ hasUpdate: false, currentVersion: '1.0.0' }) },
  })
  await t.mock.module('../import/archive-source-runtime', {
    namedExports: {
      getArchiveImportSourceManager: () => ({
        prepareLocalArchive: async () => ({ sourceId: 'archive', chats: [] }),
        withMaterializedChat: async (_id: string, _chat: string, read: (path: string) => unknown) =>
          read('archive.json'),
        release: async () => undefined,
      }),
    },
  })
  const imported: unknown[][] = []
  const cancelled: string[] = []
  await t.mock.module('../worker/workerManager', {
    namedExports: {
      autoImport: async (
        path: string,
        progress: (value: unknown) => void,
        opts: unknown,
        _session: unknown,
        gap: unknown
      ) => {
        imported.push([path, opts, gap])
        progress({ stage: 'parsing', percentage: 0 })
        return { success: true, sessionId: 'imported' }
      },
      autoImportBatch: async (id: string, items: Array<{ id: string }>, progress: (value: unknown) => void) => {
        progress({ batchIndex: 0, batchEvent: 'progress', stage: 'parsing', percentage: 0 })
        await new Promise<void>((resolve) => setImmediate(resolve))
        return items.map((item) => ({
          id: item.id,
          status: cancelled.includes(id) ? 'cancelled' : 'success',
          result: { success: true, sessionId: 'second' },
        }))
      },
      cancelAutoImportBatch: async (id: string) => {
        cancelled.push(id)
      },
      incrementalImport: async () => ({ success: true, newMessageCount: 2 }),
      exportFilterResultToFile: async () => ({ success: true, filePath: 'results.txt' }),
    },
  })
  await import('../../preload/index.js')
  const { registerInternalApiIpc } = await import('../internal-api/server.js')
  const { registerWindowHandlers } = await import('./window.js')
  const { registerApiHandlers } = await import('./api.js')
  const { registerChatHandlers } = await import('./chat.js')
  const { registerNetworkHandlers } = await import('./network.js')
  const { registerCacheHandlers } = await import('./cache.js')
  const { registerDemoHandlers } = await import('./demo.js')
  const { registerMessagesHandlers } = await import('./messages.js')
  const { ElectronImportAdapter } = await import('../../../../src/services/import/electron.js')
  const ctx = {
    ...ipc,
    handleTask: ipc.handle,
    getWindow: () => win,
    requestExit: async () => {
      quits++
      return true
    },
  } as never
  registerInternalApiIpc(ipc, entry)
  registerWindowHandlers(ctx)
  registerApiHandlers(ipc, { setPort: () => assert.fail('Invalid port reached server') } as never)
  registerChatHandlers(ctx)
  registerMessagesHandlers(ctx)
  registerDemoHandlers(ctx)
  registerNetworkHandlers(ctx)
  registerCacheHandlers(ctx)
  assert.equal((await api.networkApi.saveProxyConfig({ mode: 'system', url: '' })).success, false)
  assert.equal((await api.cacheApi.setDataDir(null)).requiresRelaunch, false)
  assert.equal((await api.cacheApi.setDataDir('/temp')).requiresRelaunch, true)
  assert.deepEqual(await api.internalApi.getEndpoint(), entry)
  assert.equal((await api.api.app.fetchRemoteConfig('http://invalid.test/')).success, false)
  assert.deepEqual(await api.api.app.checkUpdate(), { hasUpdate: false, currentVersion: '1.0.0' })
  await assert.rejects(api.apiServerApi.setPort(65536), RangeError)
  event.senderFrame = { ...frame }
  await assert.rejects(api.internalApi.getEndpoint())
  api.api.quit()
  event.senderFrame = frame
  frame.url = 'https://elsewhere.test/'
  await assert.rejects(api.internalApi.getEndpoint())
  api.api.closeWindow()
  frame.url = 'http://localhost:13100/#/settings'
  destroyed = true
  await assert.rejects(api.internalApi.getEndpoint())
  destroyed = false
  api.api.closeWindow()
  api.api.quit()
  assert.deepEqual([closes, quits], [1, 1])
  const changes: unknown[] = []
  const stop = api.apiServerApi.onImportCompleted((source) => changes.push(source))
  frame.send('api:importCompleted', 'pull')
  frame.send('api:importCompleted')
  stop()
  frame.send('api:importCompleted')
  assert.deepEqual(changes, ['pull', undefined])
  Object.defineProperty(globalThis, 'window', { configurable: true, value: api })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })
  const adapter = new ElectronImportAdapter()
  const stages: string[] = []
  assert.equal((await adapter.importDemo('en', (p) => stages.push(p.stage))).success, false)
  assert.deepEqual(stages, ['importing'])
  assert.equal(page.listenerCount('demo:progress'), 0)
  const values: number[] = []
  const file = { path: String.raw`C:\data\chat.json` } as unknown as File
  const result = await adapter.importFile(file, { formatId: 'test', sessionGapThreshold: 3600 }, (p) =>
    values.push(p.progress)
  )
  assert.equal(result.sessionId, 'imported')
  assert.deepEqual(values, [5, 0])
  assert.deepEqual(imported[0], [String.raw`C:\data\chat.json`, { formatId: 'test' }, 3600])
  assert.equal((await adapter.importFile({ path: '' } as unknown as File)).success, false)
  const batch = adapter.importBatch([{ id: 'x', file: '/file.json' }], undefined, (p) =>
    values.push(p.progress!.progress)
  )
  adapter.cancelActiveImport()
  assert.equal((await batch)[0].status, 'cancelled')
  assert.equal(values.at(-1), 0)
  assert.equal((await adapter.importBatch([{ id: 'y', file: '/second.json' }]))[0].status, 'success')
  assert.equal((await adapter.importPreparedChat('archive', 'a')).sessionId, 'imported')
  assert.equal((await adapter.incrementalImport('s', '/file.json')).newMessageCount, 2)
  assert.equal(
    (await api.aiApi.exportFilterResultToFile({ sessionId: 's', sessionName: 'chat', outputDir: '/test' })).filePath,
    'results.txt'
  )
  assert.equal(page.listenerCount('chat:importProgress'), 0)
  assert.equal(page.listenerCount('chat:importBatchProgress'), 0)
})
