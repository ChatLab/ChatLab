import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'

test('the desktop shell can start before services and subscribes to external imports once', async (t) => {
  const events = new Set<(source?: 'pull') => void>()
  const locales: string[] = []
  const endpoint = { baseUrl: 'http://127.0.0.1', token: 'test' }
  Object.defineProperties(globalThis, {
    __IS_ELECTRON__: { configurable: true, value: true },
    localStorage: { configurable: true, value: { getItem: () => null } },
    window: {
      configurable: true,
      value: {
        api: {
          setLocale: (lang: string) => locales.push(lang),
          app: {
            fetchRemoteConfig: async () => ({ success: true, data: { version: '1.1.0' } }),
          },
        },
        internalApi: { getEndpoint: async () => endpoint },
        apiServerApi: {
          getStatus: async () => ({ running: true, port: 3111, startedAt: 1, error: null }),
          onImportCompleted: (cb: (source?: 'pull') => void) => {
            events.add(cb)
            return () => events.delete(cb)
          },
        },
      },
    },
  })
  t.after(() => {
    for (const name of ['window', 'localStorage', '__IS_ELECTRON__']) Reflect.deleteProperty(globalThis, name)
  })
  t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const { getDesktopBridge } = await import('./desktop')
  const { useApiServerStore } = await import('@/stores/apiServer')
  const { useSessionStore } = await import('@/stores/session')
  const { useSettingsStore } = await import('@/stores/settings')
  const { initServices, usePlatformService } = await import('./index')
  setActivePinia(createPinia())
  const store = useApiServerStore()
  t.after(() => store.$dispose())
  assert.deepEqual(await getDesktopBridge()?.internal.getEndpoint(), endpoint)
  const settings = useSettingsStore()
  settings.confirmLocale()
  assert.deepEqual(locales, [settings.locale])
  await initServices()
  await store.fetchStatus()
  assert.equal(store.status.port, 3111)
  assert.equal((await usePlatformService().getUpdateInfo('1.0.0')).hasUpdate, true)
  const refreshes: Array<string[] | null> = []
  t.mock.method(useSessionStore(), 'refreshSessionData', async (ids: string[] | null) => {
    refreshes.push(ids)
  })
  const old = store.listenPullResult()
  const stop = store.listenPullResult()
  old()
  for (const emit of events) emit('pull')
  assert.deepEqual(refreshes, [])
  for (const emit of events) emit()
  assert.deepEqual(refreshes, [null])
  stop()
  for (const emit of events) emit()
  assert.deepEqual(refreshes, [null])
})
