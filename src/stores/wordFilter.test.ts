import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { createApp } from 'vue'
import { PreferencesManager } from '../../packages/node-runtime/src/preferences'
import type { Preferences } from '@openchatlab/shared-types'
import { backendPersistPlugin, initBackendPersist } from '@/plugins/backendPersist'
import { BrowserPreferencesAdapter } from '@/services/preferences/browser'
import { useWordFilterStore } from './wordFilter'

const schemes = ['a', 'b'].map((id) => ({ id, name: id, words: [id], createdAt: 1 }))

function reload(filter: Preferences['wordFilter']) {
  const store = useWordFilterStore(createPinia())
  store.$patch(filter)
  return store
}

test('legacy overrides follow the default only when their scheme is missing, preserving explicit opt-outs', () => {
  const store = reload({
    schemes,
    defaultSchemeId: 'a',
    sessionSchemeOverrides: { stale: 'removed', disabled: null, selected: 'b' },
  })
  assert.equal(store.getActiveSchemeId('stale'), 'a')
  assert.deepEqual(store.getExcludeWords('stale'), ['a'])
  assert.deepEqual(store.getExcludeWords('disabled'), [])
  assert.deepEqual(store.getExcludeWords('selected'), ['b'])
})

test('deleting a filter restores default words after both Node and browser reloads', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const dir = mkdtempSync(join(tmpdir(), 'chatlab-filter-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manager = new PreferencesManager(dir)
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
  const browser = new BrowserPreferencesAdapter(storage)
  const initial = { wordFilter: { schemes, defaultSchemeId: 'a', sessionSchemeOverrides: { one: 'b', two: null } } }
  assert.ok(manager.save(initial).success)
  assert.ok((await browser.savePreferences(initial)).success)
  const pinia = createPinia().use(backendPersistPlugin)
  createApp({}).use(pinia)
  setActivePinia(pinia)
  await initBackendPersist({
    getPreferences: async () => manager.loadStrict(),
    savePreferences: async (patch) =>
      manager.save(patch).success ? browser.savePreferences(patch) : { success: false },
  })
  const store = useWordFilterStore(pinia)
  const reloadBoth = async () => {
    t.mock.timers.tick(500)
    await settle()
    return [
      new PreferencesManager(dir).loadStrict(),
      await new BrowserPreferencesAdapter(storage).getPreferences(),
    ].map((prefs) => reload(prefs.wordFilter))
  }

  store.setDefaultScheme(null)
  for (const saved of await reloadBoth()) {
    assert.equal(saved.defaultSchemeId, null)
    assert.deepEqual(saved.sessionSchemeOverrides, { one: 'b', two: null })
    assert.deepEqual(saved.getExcludeWords('one'), ['b'])
  }
  store.setDefaultScheme('a')
  store.deleteScheme('b')
  for (const saved of await reloadBoth()) {
    assert.deepEqual(saved.sessionSchemeOverrides, { two: null })
    assert.deepEqual(saved.getExcludeWords('one'), ['a'])
    assert.deepEqual(saved.getExcludeWords('two'), [])
    assert.equal(saved.getSchemeById('b'), undefined)
  }
  store.clearSessionScheme('two')
  for (const saved of await reloadBoth()) {
    assert.deepEqual(saved.sessionSchemeOverrides, {})
    assert.deepEqual(saved.getExcludeWords('two'), ['a'])
  }
})
