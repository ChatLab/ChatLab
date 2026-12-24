import type { AnalyticsEventName } from '@openchatlab/shared-types'
import type { PlatformAdapter, RemoteConfigResult, CheckUpdateResult } from './types'

declare const __APP_VERSION__: string

export class BrowserPlatformAdapter implements PlatformAdapter {
  constructor(private readonly version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'web-wasm') {}

  async getVersion(): Promise<string> {
    return this.version
  }

  async fetchRemoteConfig(url: string): Promise<RemoteConfigResult> {
    try {
      const response = await fetch(url)
      if (!response.ok) return { success: false, error: `HTTP ${response.status}` }
      const contentType = response.headers.get('content-type') ?? ''
      const data = contentType.includes('application/json') ? await response.json() : await response.text()
      return { success: true, data }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async getAnalyticsEnabled(): Promise<boolean> {
    return false
  }

  async setAnalyticsEnabled(_enabled: boolean): Promise<{ success: boolean }> {
    return { success: false }
  }

  async trackDailyActive(locale: string): Promise<void> {
    void locale
  }

  async trackAnalyticsEvent(eventName: AnalyticsEventName, properties?: Record<string, unknown>): Promise<void> {
    void eventName
    void properties
  }

  async copyImageToClipboard(_dataUrl: string): Promise<{ success: boolean; error?: string }> {
    return { success: false, error: 'Image clipboard is not available in Web WASM yet' }
  }

  async getUpdateInfo(): Promise<CheckUpdateResult> {
    return { hasUpdate: false, currentVersion: this.version }
  }
}
