import { IS_ELECTRON } from '@/utils/platform'
import { getRegisteredAdapter } from './registry'

// The shell needs its endpoint, theme and lock before the service registry is ready.
export function getDesktopBridge() {
  if (!IS_ELECTRON || !window.api) return
  return {
    app: window.api.app,
    dialog: window.api.dialog,
    window: window.api,
    internal: window.internalApi,
    security: window.securityApi,
    network: window.networkApi,
    apiServer: window.apiServerApi,
    cache: window.cacheApi,
  }
}

export type DesktopService = NonNullable<ReturnType<typeof getDesktopBridge>>

export function useDesktopService() {
  return getRegisteredAdapter<DesktopService>('desktop')
}
