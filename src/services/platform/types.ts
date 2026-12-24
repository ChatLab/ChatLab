import type { AnalyticsEventName } from '@openchatlab/shared-types'

export interface RemoteConfigResult {
  success: boolean
  data?: unknown
  error?: string
}

export interface CheckUpdateResult {
  hasUpdate: boolean
  currentVersion: string
  latestVersion?: string
  error?: string
}

export interface PlatformAdapter {
  getVersion(): Promise<string>
  fetchRemoteConfig(url: string): Promise<RemoteConfigResult>

  getUpdateInfo(currentVersion: string): Promise<CheckUpdateResult>

  getAnalyticsEnabled(): Promise<boolean>
  setAnalyticsEnabled(enabled: boolean): Promise<{ success: boolean }>
  trackDailyActive(locale: string): Promise<void>
  trackAnalyticsEvent(eventName: AnalyticsEventName, properties?: Record<string, unknown>): Promise<void>

  copyImageToClipboard(dataUrl: string): Promise<{ success: boolean; error?: string }>
}
