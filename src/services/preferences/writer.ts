import { reportError } from '../log-report'
import type { PreferencesPatch } from './types'

type UnsavedHandler = (retry: () => void) => void

// These three preferences accept field-level patches. Arrays and full configurations replace their old values.
export function mergePreferencePatches(previous: PreferencesPatch, next: PreferencesPatch): PreferencesPatch {
  const merged = { ...previous, ...next }
  if (next.aiGlobalSettings) merged.aiGlobalSettings = { ...previous.aiGlobalSettings, ...next.aiGlobalSettings }
  if (next.thinkingLevels) merged.thinkingLevels = { ...previous.thinkingLevels, ...next.thinkingLevels }
  if (next.wordFilter) merged.wordFilter = { ...previous.wordFilter, ...next.wordFilter }
  return merged
}

/** Serialize one save destination. A failed snapshot stays in memory until a new edit or explicit retry. */
export function createPreferenceWriter<T>(
  target: 'preferences' | 'ui' | 'locale',
  save: (value: T) => Promise<{ success: boolean }>,
  merge: (previous: T, next: T) => T,
  onUnsaved?: UnsavedHandler
) {
  let pending: T | undefined
  let writing = false

  async function flush() {
    if (writing) return
    writing = true
    try {
      while (pending !== undefined) {
        const submitted = pending
        pending = undefined
        try {
          if ((await save(submitted)).success === true) continue
        } catch {
          // Network errors and rejected writes leave the same outstanding changes.
        }
        reportError(`[Preferences] Failed to save ${target}`)
        if (pending === undefined) {
          pending = submitted
          onUnsaved?.(flush)
          break
        }
        pending = merge(submitted, pending)
      }
    } finally {
      writing = false
    }
  }

  return (value: T) => {
    pending = pending === undefined ? value : merge(pending, value)
    void flush()
  }
}

/** A single retry action covers all outstanding destinations, including failed startup reads. */
export function createSaveFailureHandler(notify?: UnsavedHandler): UnsavedHandler {
  const retries = new Set<() => void>()
  let lastNotice = -Infinity
  function retryAll() {
    const actions = [...retries]
    retries.clear()
    lastNotice = -Infinity
    for (const retry of actions) retry()
  }
  return (retry) => {
    retries.add(retry)
    const now = Date.now()
    if (now - lastNotice < 6000) return
    lastNotice = now
    notify?.(retryAll)
  }
}
