import type { PiniaPlugin, StoreGeneric } from 'pinia'
import { watch } from 'vue'
import type { Preferences, PreferencesPatch } from '@openchatlab/shared-types'
import { createPreferenceWriter, mergePreferencePatches } from '@/services/preferences/writer'
import type { PreferencesAdapter } from '@/services/preferences/types'

export interface BackendPersistConfig {
  pick: string[]
  key?: string
  serialize?: (store: Record<string, unknown>) => Partial<Preferences>
}

declare module 'pinia' {
  interface DefineStoreOptionsBase<S, Store> {
    backendPersist?: BackendPersistConfig
  }
}

type Fields = Record<string, unknown>
interface Registration {
  store: StoreGeneric
  config: BackendPersistConfig
  // Changed fields, plus the specific keys edited inside object preferences.
  dirty: Map<string, Set<string>>
}

const stores = new Map<string, Registration>()
let service: Pick<PreferencesAdapter, 'getPreferences' | 'savePreferences'> | undefined
let saveChanges: ReturnType<typeof createPreferenceWriter<PreferencesPatch>>
let onUnsaved: ((retry: () => void) => void) | undefined
let hydrated: Preferences | undefined
let reading: Promise<void> | undefined
let applying = false
let timer: ReturnType<typeof setTimeout> | undefined

function isRecord(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Collections start empty. Before the first successful read, absence cannot mean deletion.
function mergeEarlyEdit(remote: unknown, local: unknown): unknown {
  if (Array.isArray(remote) && Array.isArray(local)) {
    const byId = new Map()
    for (const item of [...remote, ...local]) byId.set(typeof item === 'string' ? item : item.id, item)
    return [...byId.values()]
  }
  if (isRecord(remote) && isRecord(local)) return { ...remote, ...local }
  return local
}

function hydrate({ store, config, dirty }: Registration, prefs: Preferences) {
  const source = config.key ? (prefs as unknown as Fields)[config.key] : prefs
  if (!isRecord(source)) return
  store.$patch((state) => {
    for (const field of config.pick) {
      const remote = source[field]
      if (remote === undefined) continue
      const keys = dirty.get(field)
      const local = state[field]
      if (isRecord(local) && isRecord(remote)) {
        const merged = { ...local, ...remote }
        for (const key of keys ?? []) merged[key] = mergeEarlyEdit(remote[key], local[key])
        state[field] = merged
      } else {
        state[field] = keys ? mergeEarlyEdit(remote, local) : remote
      }
    }
  })
}

function snapshot({ store, config }: Registration, field: string) {
  const values = config.serialize?.(store.$state) ?? store.$state
  return JSON.stringify((values as Fields)[field])
}

function collectChanges(): PreferencesPatch {
  const patch: Fields = {}
  for (const entry of stores.values()) {
    const { dirty, config } = entry
    if (!dirty.size) continue
    const fields: Fields = {}
    for (const [field, keys] of dirty) {
      const value = JSON.parse(snapshot(entry, field))
      fields[field] =
        field === 'thinkingLevels' || field === 'aiGlobalSettings'
          ? Object.fromEntries([...keys].map((key) => [key, value[key]]))
          : value
    }
    if (config.key) patch[config.key] = fields
    else Object.assign(patch, fields)
    dirty.clear()
  }
  return patch as PreferencesPatch
}

function hasChanges() {
  return [...stores.values()].some(({ dirty }) => dirty.size > 0)
}

function readPreferences() {
  return (reading ??= loadPreferences())
}

async function loadPreferences() {
  if (!service) return
  try {
    const prefs = await service.getPreferences()
    applying = true
    for (const entry of stores.values()) hydrate(entry, prefs)
    hydrated = prefs
  } catch {
    console.warn('[BackendPersist] Preferences unavailable, keeping local edits')
  } finally {
    applying = false
    reading = undefined
  }
}

async function flushSave() {
  if (!service || reading || !hasChanges()) return
  if (!hydrated) await readPreferences()
  if (!hydrated) {
    onUnsaved?.(flushSave)
    return
  }
  saveChanges(collectChanges())
}

export async function flushBackendPreferences(): Promise<boolean> {
  if (!service) return !hasChanges()
  do {
    clearTimeout(timer)
    if (reading) await reading
    await flushSave()
    if (!hydrated && hasChanges()) return false
    if (!(await saveChanges.flush())) return false
  } while (hasChanges())
  return true
}

function scheduleSave() {
  if (!service || reading) return
  clearTimeout(timer)
  timer = setTimeout(flushSave, 500)
}

export async function initBackendPersist(
  adapter: Pick<PreferencesAdapter, 'getPreferences' | 'savePreferences'>,
  notifyUnsaved?: (retry: () => void) => void
) {
  service = adapter
  onUnsaved = notifyUnsaved
  saveChanges = createPreferenceWriter(
    'preferences',
    (patch) => adapter.savePreferences(patch),
    mergePreferencePatches,
    notifyUnsaved
  )
  await readPreferences()
  if (hasChanges()) scheduleSave()
}

export const backendPersistPlugin: PiniaPlugin = ({ store, options }) => {
  const config = options.backendPersist
  if (!config) return
  const entry: Registration = { store, config, dirty: new Map() }
  stores.set(store.$id, entry)
  if (hydrated) hydrate(entry, hydrated)

  for (const field of config.pick) {
    // Observe the persisted representation. Runtime-only built-in rule changes are invisible here.
    watch(
      () => snapshot(entry, field),
      (next, previous) => {
        if (applying) return
        const keys = entry.dirty.get(field) ?? new Set<string>()
        const current = JSON.parse(next)
        if (isRecord(current)) {
          const before = JSON.parse(previous)
          for (const key of new Set([...Object.keys(before), ...Object.keys(current)])) {
            if (JSON.stringify(current[key]) !== JSON.stringify(before[key])) keys.add(key)
          }
        }
        entry.dirty.set(field, keys)
        scheduleSave()
      },
      { flush: 'sync' }
    )
  }
}
