/**
 * Preferences Service Types
 *
 * Re-exports shared types from @openchatlab/shared-types
 * and defines adapter interface for platform-specific implementations.
 */

export type {
  Preferences,
  PreferencesPatch,
  AIGlobalSettings,
  AIPreprocessConfig,
  WordFilterScheme,
  KeywordTemplate,
  DesensitizeRule,
  UiConfig,
} from '@openchatlab/shared-types'

import type { Preferences, PreferencesPatch, UiConfig } from '@openchatlab/shared-types'

export interface PresentationPreferences {
  locale: string
  uiConfig: UiConfig
}

export interface PreferencesAdapter {
  getPresentationPreferences(): Promise<PresentationPreferences>
  getPreferences(): Promise<Preferences>
  savePreferences(partial: PreferencesPatch): Promise<{ success: boolean; error?: string }>
  getUiConfig(): Promise<UiConfig>
  saveUiConfig(partial: Partial<UiConfig>): Promise<{ success: boolean; error?: string }>
  getLocale(): Promise<string>
  saveLocale(lang: string): Promise<{ success: boolean; error?: string }>
}
