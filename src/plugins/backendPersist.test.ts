import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { FetchPreferencesAdapter } from '../services/preferences/fetch'
import { BrowserPreferencesAdapter } from '../services/preferences/browser'
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Preferences } from '@openchatlab/shared-types'
import { usePromptStore } from '../stores/prompt'
import { useWordFilterStore } from '../stores/wordFilter'
import { backendPersistPlugin, flushBackendPreferences, initBackendPersist } from './backendPersist'

function installPinia() {
  const pinia = createPinia().use(backendPersistPlugin)
  createApp({}).use(pinia)
  setActivePinia(pinia)
}

test('backend hydration preserves edits made while preferences are still loading', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  installPinia()

  const store = usePromptStore()
  const saved: Array<Record<string, unknown>> = []
  const prior = { id: 'old', name: 'existing', keywords: [] }
  const added = { id: 'new', name: 'local', keywords: ['one'] }
  store.addCustomKeywordTemplate(added)
  store.updateAIGlobalSettings({ maxMessagesPerRequest: 500 })
  store.setThinkingLevel('new', 'model', 'high')
  await initBackendPersist({
    getPreferences: async () =>
      ({
        aiGlobalSettings: { ...store.aiGlobalSettings, maxMessagesPerRequest: 900, enableAutoSkill: false },
        thinkingLevels: { 'old:model': 'low' },
        customKeywordTemplates: [prior],
        deletedPresetTemplateIds: ['deleted'],
        wordFilter: { defaultSchemeId: 'default', schemes: [], sessionSchemeOverrides: {} },
      }) as unknown as Preferences,
    savePreferences: async (partial) => {
      saved.push({ ...partial })
      return { success: true }
    },
  })
  assert.equal(store.aiGlobalSettings.enableAutoSkill, false)
  assert.equal(store.aiGlobalSettings.maxMessagesPerRequest, 500)
  assert.equal(store.getThinkingLevel('old', 'model'), 'low')
  assert.equal(useWordFilterStore().defaultSchemeId, 'default')
  store.setThinkingLevel('second', 'model', 'high')
  t.mock.timers.tick(500)
  await Promise.resolve()
  assert.deepEqual(saved, [
    {
      aiGlobalSettings: { maxMessagesPerRequest: 500 },
      customKeywordTemplates: [prior, added],
      thinkingLevels: { 'new:model': 'high', 'second:model': 'high' },
    },
  ])
})

test('failed HTTP saves survive a later store edit and slow writes cannot roll back a newer value', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const values = new Map<string, string>()
  const disk = new BrowserPreferencesAdapter({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  })
  await disk.savePreferences({ aiGlobalSettings: { enableAutoSkill: false }, thinkingLevels: { original: 'low' } })
  const slow = Promise.withResolvers<void>()
  const offline = Promise.withResolvers<void>()
  let mode: 'refuse' | 'slow' | 'offline' | 'ok' = 'refuse'
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    if (init.method !== 'PATCH') return Response.json(await disk.getPreferences())
    if (mode === 'refuse') return Response.json({ success: false })
    if (mode === 'slow') await slow.promise
    if (mode === 'offline') await offline.promise
    return Response.json(await disk.savePreferences(JSON.parse(String(init.body))))
  })

  installPinia()
  const prompt = usePromptStore()
  const filters = useWordFilterStore()
  let retry: (() => void) | undefined
  await initBackendPersist(new FetchPreferencesAdapter(), (action) => {
    retry = action
  })
  const flush = async () => {
    t.mock.timers.tick(500)
    await settle()
  }
  prompt.setThinkingLevel('early', 'model', 'high')
  await flush()
  mode = 'ok'
  await flush()
  assert.equal((await disk.getPreferences()).thinkingLevels['early:model'], undefined)
  filters.createScheme('new')
  await flush()
  const saved = await disk.getPreferences()
  assert.deepEqual(saved.thinkingLevels, { original: 'low', 'early:model': 'high' })
  assert.equal(saved.wordFilter.schemes[0].name, 'new')
  assert.ok(retry)

  mode = 'slow'
  prompt.updateAIGlobalSettings({ maxMessagesPerRequest: 600 })
  await flush()
  mode = 'ok'
  let exitSaved = false
  const exit = flushBackendPreferences().then((result) => {
    exitSaved = result
  })
  prompt.updateAIGlobalSettings({ maxMessagesPerRequest: 700 })
  await settle()
  assert.equal(exitSaved, false)
  slow.resolve()
  await exit
  assert.equal(exitSaved, true)
  retry()
  await settle()
  assert.deepEqual((await disk.getPreferences()).aiGlobalSettings, {
    enableAutoSkill: false,
    maxMessagesPerRequest: 700,
  })

  mode = 'offline'
  prompt.setThinkingLevel('one', 'model', 'low')
  prompt.setThinkingLevel('two', 'model', 'high')
  await flush()
  mode = 'ok'
  prompt.setThinkingLevel('one', 'model', 'high')
  await flush()
  offline.reject(new Error('Disconnected'))
  await settle()
  assert.deepEqual((await disk.getPreferences()).thinkingLevels, {
    original: 'low',
    'early:model': 'high',
    'one:model': 'high',
    'two:model': 'high',
  })
})
