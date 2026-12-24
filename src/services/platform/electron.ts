import { isNewerStableVersion } from '@openchatlab/core'
import type { AnalyticsEventName } from '@openchatlab/shared-types'
import type { PlatformAdapter, RemoteConfigResult, CheckUpdateResult } from './types'

export class ElectronPlatformAdapter implements PlatformAdapter {
  constructor(private readonly api: Window['api']) {}

  getVersion(): Promise<string> {
    return this.api.app.getVersion()
  }

  fetchRemoteConfig(url: string): Promise<RemoteConfigResult> {
    return this.api.app.fetchRemoteConfig(url)
  }

  getAnalyticsEnabled(): Promise<boolean> {
    return this.api.app.getAnalyticsEnabled()
  }

  setAnalyticsEnabled(enabled: boolean): Promise<{ success: boolean }> {
    return this.api.app.setAnalyticsEnabled(enabled)
  }

  trackDailyActive(locale: string): Promise<void> {
    return this.api.app.trackDailyActive(locale)
  }

  trackAnalyticsEvent(eventName: AnalyticsEventName, properties?: Record<string, unknown>): Promise<void> {
    return this.api.app.trackAnalyticsEvent(eventName, properties)
  }

  copyImageToClipboard(dataUrl: string): Promise<{ success: boolean; error?: string }> {
    return this.api.clipboard.copyImage(dataUrl)
  }

  async getUpdateInfo(currentVersion: string): Promise<CheckUpdateResult> {
    const result = await this.fetchRemoteConfig('https://chatlab.fun/latest-version')
    if (!result.success) return { currentVersion, hasUpdate: false, error: result.error || 'Version lookup failed' }
    const version = (result.data as { version?: unknown } | null)?.version
    const latestVersion = typeof version === 'string' ? version : undefined
    return {
      currentVersion,
      latestVersion,
      hasUpdate: !!latestVersion && isNewerStableVersion(latestVersion, currentVersion),
    }
  }
}
