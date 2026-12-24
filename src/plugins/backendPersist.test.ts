import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { Preferences } from '@openchatlab/shared-types'
import { usePromptStore } from '../stores/prompt'
import { useWordFilterStore } from '../stores/wordFilter'
import { backendPersistPlugin, initBackendPersist } from './backendPersist'

test('backend hydration preserves edits made while preferences are still loading', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })

  const pinia = createPinia()
  pinia.use(backendPersistPlugin)
  createApp({ render: () => null }).use(pinia)
  setActivePinia(pinia)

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
