import type { Preferences, PreferencesPatch, PreferencesAdapter, PresentationPreferences, UiConfig } from './types'

const PREFERENCES_KEY = 'chatlab:web-wasm:preferences'
const UI_CONFIG_KEY = 'chatlab:web-wasm:ui-config'
export const WEB_WASM_LOCALE_STORAGE_KEY = 'chatlab:web-wasm:locale'

type StoredUiConfig = Omit<UiConfig, 'default_session_tab'> & {
  default_session_tab: UiConfig['default_session_tab'] | 'overview'
}

const DEFAULT_UI_CONFIG: UiConfig = {
  default_session_tab: 'insights',
  session_gap_threshold: 1800,
  summary_strategy: 'standard',
}

export class BrowserPreferencesAdapter implements PreferencesAdapter {
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'>

  constructor(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    this.storage = storage ?? globalThis.localStorage ?? createMemoryStorage()
  }

  async getPresentationPreferences(): Promise<PresentationPreferences> {
    const [uiConfig, locale] = await Promise.all([this.getUiConfig(), this.getLocale()])
    return { uiConfig, locale }
  }

  async getPreferences(): Promise<Preferences> {
    return this.readPreferences()
  }

  private readPreferences(): Preferences {
    const raw = this.storage.getItem(PREFERENCES_KEY)
    if (raw === null) return {} as Preferences
    const prefs = JSON.parse(raw)
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw new Error('Invalid preferences')
    return prefs
  }

  async savePreferences(partial: PreferencesPatch): Promise<{ success: boolean; error?: string }> {
    try {
      const current = this.readPreferences()
      const next = { ...current, ...partial }
      if (partial.aiGlobalSettings) next.aiGlobalSettings = { ...current.aiGlobalSettings, ...partial.aiGlobalSettings }
      if (partial.thinkingLevels) next.thinkingLevels = { ...current.thinkingLevels, ...partial.thinkingLevels }
      if (partial.wordFilter) next.wordFilter = { ...current.wordFilter, ...partial.wordFilter }
      this.storage.setItem(PREFERENCES_KEY, JSON.stringify(next))
      return { success: true }
    } catch {
      return { success: false, error: 'Failed to save browser preferences' }
    }
  }

  async getUiConfig(): Promise<UiConfig> {
    const config = this.readJson<StoredUiConfig>(UI_CONFIG_KEY, DEFAULT_UI_CONFIG)
    return {
      ...config,
      default_session_tab: config.default_session_tab === 'overview' ? 'insights' : config.default_session_tab,
    }
  }

  async saveUiConfig(partial: Partial<UiConfig>): Promise<{ success: boolean; error?: string }> {
    return this.mergeJson(UI_CONFIG_KEY, partial, DEFAULT_UI_CONFIG)
  }

  async getLocale(): Promise<string> {
    return this.storage.getItem(WEB_WASM_LOCALE_STORAGE_KEY) ?? ''
  }

  async saveLocale(lang: string): Promise<{ success: boolean; error?: string }> {
    try {
      this.storage.setItem(WEB_WASM_LOCALE_STORAGE_KEY, lang)
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  private readJson<T>(key: string, fallback: T): T {
    try {
      const raw = this.storage.getItem(key)
      if (!raw) return structuredClone(fallback)
      return { ...structuredClone(fallback), ...(JSON.parse(raw) as T) }
    } catch {
      return structuredClone(fallback)
    }
  }

  private async mergeJson<T extends object>(
    key: string,
    partial: Partial<T>,
    fallback = {} as T
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const current = this.readJson(key, fallback)
      this.storage.setItem(key, JSON.stringify({ ...current, ...partial }))
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  }
}
