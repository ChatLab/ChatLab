import assert from 'node:assert/strict'
import { setImmediate as waitForImmediate } from 'node:timers/promises'
import test from 'node:test'
import { backendPersistPlugin } from '@/plugins/backendPersist'
import { usePromptStore } from '@/stores/prompt'
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Preferences, PreferencesAdapter, PresentationPreferences, UiConfig } from '@/services'
import { BrowserPreferencesAdapter } from '@/services/preferences/browser'
import { registerAdapter } from '@/services/registry'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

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

test('keeps early UI edits and retries unreadable preferences before saving model choices', async (t) => {
  Object.defineProperties(globalThis, {
    localStorage: { configurable: true, value: createMemoryStorage() },
    sessionStorage: { configurable: true, value: createMemoryStorage() },
    window: { configurable: true, value: {} },
  })

  const preferences = createDeferred<Preferences>()
  let readable = false
  const saved: unknown[] = []
  let retry: (() => void) | undefined
  const presentation = createDeferred<PresentationPreferences>()
  const savedUiConfig: Array<Partial<UiConfig>> = []
  const savedLocales: string[] = []

  const storage = createMemoryStorage()
  let unavailable = false
  const browser = new BrowserPreferencesAdapter({
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => {
      if (unavailable) throw new Error('Storage full')
      storage.setItem(key, value)
    },
  })
  const notices: Array<() => void> = []
  registerAdapter('preferences', {
    getPresentationPreferences: async () => {
      throw new Error('the existing bootstrap request should be reused')
    },
    getPreferences: async () => {
      if (!readable) throw new Error('read failed')
      return preferences.promise
    },
    savePreferences: async (patch) => {
      saved.push(patch)
      return { success: true }
    },
    getUiConfig: async () => ({
      default_session_tab: 'insights',
      session_gap_threshold: 1800,
      summary_strategy: 'standard',
    }),
    saveUiConfig: async (partial) => {
      savedUiConfig.push(partial)
      return browser.saveUiConfig(partial)
    },
    getLocale: async () => '',
    saveLocale: async (locale) => {
      savedLocales.push(locale)
      if (unavailable) throw new Error('Disconnected')
      return browser.saveLocale(locale)
    },
  } satisfies PreferencesAdapter)

  const pinia = createPinia().use(backendPersistPlugin)
  createApp({}).use(pinia)
  setActivePinia(pinia)
  const { initPreferencesSync } = await import('./usePreferencesSync')
  const { getSessionGapThreshold, getSummaryStrategy } = await import('./useUiConfig')
  const { useSettingsStore } = await import('@/stores/settings')
  const settingsStore = useSettingsStore()
  registerAdapter('ai', { mergeDesensitizeRules: async () => [] })
  const initialization = initPreferencesSync({
    onUnsaved: (action) => {
      retry = action
      notices.push(action)
    },
    presentationPromise: presentation.promise,
    hydratePresentationLocale: false,
  })

  settingsStore.setUiConfig('default_session_tab', 'ai-chat')
  settingsStore.setUiConfig('session_gap_threshold', 3600)
  await settingsStore.setLocale('zh-TW')

  await waitForImmediate()
  assert.deepEqual(savedLocales, ['zh-TW'])

  presentation.resolve({
    locale: 'ja-JP',
    uiConfig: {
      default_session_tab: 'insights',
      session_gap_threshold: 600,
      summary_strategy: 'brief',
    },
  })
  await waitForImmediate()

  assert.equal(settingsStore.defaultSessionTab, 'ai-chat')
  assert.equal(settingsStore.locale, 'zh-TW')
  assert.equal(getSessionGapThreshold(), 3600)
  assert.equal(getSummaryStrategy(), 'brief')
  assert.deepEqual(settingsStore.uiConfig, {
    default_session_tab: 'ai-chat',
    session_gap_threshold: 3600,
    summary_strategy: 'brief',
  })
  assert.deepEqual(savedUiConfig, [{ default_session_tab: 'ai-chat' }, { session_gap_threshold: 3600 }])

  settingsStore.setUiConfig('summary_strategy', 'standard')
  assert.equal(getSummaryStrategy(), 'standard')
  await waitForImmediate()
  assert.deepEqual(savedUiConfig, [
    { default_session_tab: 'ai-chat' },
    { session_gap_threshold: 3600 },
    { summary_strategy: 'standard' },
  ])

  await initialization
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const prompt = usePromptStore()
  prompt.setThinkingLevel('model', 'one', 'low')
  t.mock.timers.tick(500)
  await waitForImmediate()
  assert.deepEqual(saved, [])
  assert.ok(retry)
  readable = true
  retry()
  prompt.setThinkingLevel('model', 'two', 'high')
  preferences.resolve({
    customKeywordTemplates: [{ id: 'old', name: 'prior', keywords: [] }],
  } as unknown as Preferences)
  await waitForImmediate()
  assert.equal(prompt.customKeywordTemplates[0].id, 'old')
  assert.deepEqual(saved, [{ thinkingLevels: { 'model:one': 'low', 'model:two': 'high' } }])
  // Storage errors and a rejected locale request share a retry for the affected settings.
  unavailable = true
  notices.length = 0
  settingsStore.setUiConfig('session_gap_threshold', 7200)
  await settingsStore.setLocale('ja-JP')
  await waitForImmediate()
  assert.equal((await browser.getUiConfig()).session_gap_threshold, 3600)
  assert.equal(await browser.getLocale(), 'zh-TW')
  assert.equal(notices.length, 1)
  unavailable = false
  notices[0]()
  await waitForImmediate()
  assert.equal((await browser.getUiConfig()).session_gap_threshold, 7200)
  assert.equal(await browser.getLocale(), 'ja-JP')
  settingsStore.confirmLocale()
  await waitForImmediate()
  assert.deepEqual(savedLocales, ['zh-TW', 'ja-JP', 'ja-JP'])
})
