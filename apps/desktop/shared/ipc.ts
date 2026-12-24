import type { AnalyticsEventName, DesktopCloseBehavior } from '@openchatlab/shared-types'
import type { SecurityApi } from './types'
import type {
  BatchImportItemResult,
  DemoImportResult,
  FormatInfo,
  ImportOptions,
  ImportProgress,
  ImportResult,
  IncrementalAnalysis,
  IncrementalImportResult,
  MultiChatEntry,
  PreparedImportSourceResult,
} from '../../../src/services/import/types'

export interface InternalEndpoint {
  baseUrl: string
  token: string
}
export type ProxyMode = 'off' | 'system' | 'manual'
export interface ProxyConfig {
  mode: ProxyMode
  url: string
}
export interface ApiServerConfig {
  enabled: boolean
  port: number
  token: string
  createdAt: number
}
export interface ApiServerStatus {
  running: boolean
  port: number | null
  startedAt: number | null
  error: string | null
}
type Result = { success: boolean; error?: string }
type BatchOptions = { concurrency?: number; sessionGapThreshold?: number }
type ImportItem = { id: string; filePath: string }
export interface ExportParams {
  sessionId: string
  sessionName: string
  outputDir: string
  format?: 'txt' | 'json' | 'markdown'
  timeFilter?: { startTs: number; endTs: number }
}
type LockRequests = {
  [M in Exclude<keyof SecurityApi, 'onLockStateChanged'> as `app-lock:${M}`]: (
    ...args: Parameters<SecurityApi[M]>
  ) => Awaited<ReturnType<SecurityApi[M]>>
}

export interface Requests extends LockRequests {
  'internal-api:getEndpoint': () => InternalEndpoint | null
  'app:getVersion': () => string
  'app:relaunch': () => void
  'app:fetchRemoteConfig': (url: string) => Result & { data?: unknown }
  'app:getOpenAtLogin': () => boolean
  'app:setOpenAtLogin': (enabled: boolean) => Result
  'app:getDesktopUiScale': () => number
  'app:setDesktopUiScale': (scale: number) => Result
  'app:getDesktopCloseBehavior': () => DesktopCloseBehavior
  'app:setDesktopCloseBehavior': (mode: DesktopCloseBehavior) => Result
  'check-update': () => { hasUpdate: false; currentVersion: string; error?: string } | undefined
  copyImage: (url: string) => Result
  'dialog:showOpenDialog': (options: Electron.OpenDialogOptions) => Electron.OpenDialogReturnValue
  'analytics:getEnabled': () => boolean
  'analytics:setEnabled': (enabled: boolean) => Result
  'analytics:trackDailyActive': (locale: string) => void
  'analytics:track': (name: AnalyticsEventName, properties?: Record<string, unknown>) => void
  'network:getProxyConfig': () => ProxyConfig
  'network:saveProxyConfig': (config: ProxyConfig) => Result
  'network:testProxyConnection': (url: string) => Result
  'cache:selectDataDir': () => Result & { path?: string }
  'cache:setDataDir': (payload: {
    path: string | null
    migrate: boolean
  }) => Result & { from?: string; to?: string; requiresRelaunch?: boolean }
  'api:getConfig': () => ApiServerConfig
  'api:getStatus': () => ApiServerStatus
  'api:setEnabled': (enabled: boolean) => ApiServerStatus
  'api:setPort': (port: number) => ApiServerStatus
  'api:regenerateToken': () => ApiServerConfig
  'chat:detectFormat': (path: string) => FormatInfo | null
  'chat:getSupportedFormats': () => FormatInfo[]
  'chat:scanMultiChatFile': (path: string) => Result & { chats: MultiChatEntry[] }
  'chat:prepareImportSource': (path: string) => PreparedImportSourceResult
  'chat:releaseImportSource': (sourceId: string) => Result
  'chat:importPreparedChat': (sourceId: string, chatId: string, options?: ImportOptions) => ImportResult
  'chat:import': (path: string) => ImportResult
  'chat:importWithOptions': (path: string, options: ImportOptions) => ImportResult
  'chat:importDirectory': (dir: string, options?: ImportOptions) => ImportResult
  'chat:importBatch': (batchId: string, items: ImportItem[], options?: BatchOptions) => BatchImportItemResult[]
  'chat:cancelImportBatch': (batchId: string) => Result
  'chat:analyzeIncrementalImport': (sessionId: string, path: string) => IncrementalAnalysis
  'chat:incrementalImport': (sessionId: string, path: string) => IncrementalImportResult
  'demo:downloadAndImport': (locale: string, options?: ImportOptions) => DemoImportResult
  'ai:exportFilterResultToFile': (params: ExportParams) => Result & { filePath?: string }
}
export type ResponseOf<K extends keyof Requests> = ReturnType<Requests[K]>
export interface Commands {
  'window-min': []
  'window-maxOrRestore': []
  'window-close': []
  'window:setThemeSource': [mode: 'system' | 'light' | 'dark']
  'window:setTitleBarOverlayColor': [color: string]
  'app:quit': []
  'app:setDebugMode': [enabled: boolean]
  'locale:change': [locale: string]
  'app:interactive': [ready: boolean]
  'app:preferencesReady': []
  'app:preferencesFlushed': [id: string, saved: boolean]
}
export interface Notifications {
  'app:prepareExit': [id: string]
  windowState: [maximized: boolean]
  'app-lock-state-changed': [locked: boolean]
  'api:startupError': [data: { error: string }]
  'api:importCompleted': [source?: 'pull']
  'chat:importProgress': [progress: ImportProgress]
  'chat:importBatchProgress': [
    progress: Omit<ImportProgress, 'progress'> & {
      batchId: string
      batchIndex: number
      batchEvent: 'start' | 'progress' | 'complete'
      percentage: number
      batchResult?: BatchImportItemResult
    },
  ]
  'demo:progress': [
    progress: {
      stage: 'downloading' | 'importing' | 'done' | 'error'
      current: number
      total: number
      message?: string
    },
  ]
}
