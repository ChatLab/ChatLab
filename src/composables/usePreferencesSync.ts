/** Keep presentation loading independent from the preferences.json read/write cycle. */

import { usePreferencesService } from '@/services'
import { useSettingsStore } from '@/stores/settings'
import { createSaveFailureHandler } from '@/services/preferences/writer'
import { initBackendPersist } from '@/plugins/backendPersist'
import type { PresentationPreferences } from '@/services/preferences/types'

export interface InitPreferencesSyncOptions {
  onUnsaved?: (retry: () => void) => void
  presentationInitialized?: boolean
  presentationPromise?: Promise<PresentationPreferences>
  hydratePresentationLocale?: boolean
}

let synced = false

export function loadPresentationPreferences(): Promise<PresentationPreferences> {
  return usePreferencesService().getPresentationPreferences()
}

export async function initPreferencesSync(options: InitPreferencesSyncOptions = {}): Promise<void> {
  if (synced) return
  synced = true

  const svc = usePreferencesService()
  const settings = useSettingsStore()
  const onUnsaved = createSaveFailureHandler(options.onUnsaved)
  settings.bindPresentationSaves(svc, onUnsaved)

  const presentationTask = options.presentationInitialized
    ? Promise.resolve()
    : (options.presentationPromise ?? svc.getPresentationPreferences())
        .then((presentation) => settings.applyPresentation(presentation, options.hydratePresentationLocale !== false))
        .catch(() => {
          console.warn('[PreferencesSync] Failed to load presentation preferences, keeping current state')
        })

  await Promise.all([initBackendPersist(svc, onUnsaved), presentationTask])
}
