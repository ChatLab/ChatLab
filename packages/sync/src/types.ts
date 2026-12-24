/**
 * @openchatlab/sync — Shared type definitions
 *
 * Platform-agnostic types used by config manager, data source manager,
 * pull engine, and scheduler.
 */

// ==================== API Server Config ====================

export interface ApiServerConfig {
  enabled: boolean
  port: number
  token: string
  createdAt: number
}

// ==================== Data Source / Import Session ====================

export interface ImportSession {
  id: string
  name: string
  remoteSessionId: string
  targetSessionId: string
  cursor?: string
  lastPullAt: number
  lastStatus: 'idle' | 'success' | 'error'
  lastError: string
  lastNewMessages: number
}

export const HTTP_PULL_CONNECTOR_ID = 'builtin.http-pull'
export type SyncMode = 'manual' | 'scheduled'

interface SourceSettings {
  id: string
  name: string
  syncMode: SyncMode
  intervalMinutes: number
  pullLimit: number
  enabled: boolean
  createdAt: number
  sessions: ImportSession[]
}

export interface HttpDataSource extends SourceSettings {
  connectorId: typeof HTTP_PULL_CONNECTOR_ID
  baseUrl: string
  token: string
}

export interface ConnectorDataSource extends SourceSettings {
  connectorId: string
  accountKey: string
}

export type DataSource = HttpDataSource | ConnectorDataSource

export function isConnectorSource(source: DataSource): source is ConnectorDataSource {
  return source.connectorId !== HTTP_PULL_CONNECTOR_ID
}

export type DataSourceUpdatable = Partial<
  Pick<HttpDataSource, 'name' | 'baseUrl' | 'token' | 'syncMode' | 'intervalMinutes' | 'pullLimit' | 'enabled'>
>

// ==================== Remote Discovery ====================

export interface RemoteSession {
  id: string
  name: string
  platform: string
  type: string
  messageCount?: number
  memberCount?: number
  lastMessageAt?: number
}

export interface RemoteSessionDiscoveryPage {
  hasMore: boolean
  nextCursor?: string
}

export interface RemoteSessionDiscoveryResult {
  sessions: RemoteSession[]
  page?: RemoteSessionDiscoveryPage
}

export interface RemoteSessionDiscoveryQuery {
  keyword?: string
  limit?: number
  cursor?: string
}

// ==================== Pull Engine Abstractions ====================

export interface FetchParams {
  since?: number
  offset?: number
  end?: number
  limit?: number
}

export interface SyncMeta {
  hasMore: boolean
  nextSince?: number
  nextOffset?: number
  watermark?: number
}

export interface ImportResult {
  success: boolean
  newMessageCount: number
  sessionId?: string
  error?: string
  needFullResync?: boolean
  /** The source page was not imported and should be retried without advancing the pull cursor. */
  retryable?: boolean
}

export interface PullSessionResult {
  success: boolean
  newMessageCount: number
  error?: string
  sourceUnavailable?: boolean
}

export interface PullProgress {
  sourceId?: string
  sessionId: string
  sessionName: string
  current: number
  pages: number
  done: boolean
}

// The host owns the per-page workspaces and must stop the producer before invoking the writer.
export interface ConnectorProvider {
  stopSetup?(): Promise<unknown> | undefined
  isAvailable(id: string): boolean
  exportSession(
    source: ConnectorDataSource,
    request: { remoteSessionId: string; mode: 'full' | 'incremental'; cursor?: string; limit: number },
    signal: AbortSignal,
    write: (file: string) => Promise<number>
  ): Promise<{ nextCursor?: string; newMessageCount: number }>
}

/**
 * Downloads remote data to a temporary file.
 * Platform implementations: Electron uses `net.request`, Node.js uses `fetch`.
 */
export interface HttpFetcher {
  fetchToTempFile(
    baseUrl: string,
    remoteSessionId: string,
    token: string,
    params: FetchParams,
    signal?: AbortSignal
  ): Promise<string>
}

/** Connector snapshots include the entire overlapping second, including identical ID-less messages. */
export type SyncImportOptions = { preserveFallbackMultiplicity?: boolean }

/**
 * Imports a downloaded temp file into a local session database.
 * Platform implementations: Electron uses worker IPC, Server uses DatabaseManager.
 */
export interface DataImporter {
  /**
   * Import temp file into an existing or new local session.
   * If `targetSessionId` is provided, attempt incremental import.
   * Otherwise, create a new session (using `externalId` for deterministic naming).
   */
  importFile(
    tempFile: string,
    targetSessionId: string | undefined,
    externalId: string,
    options?: SyncImportOptions
  ): Promise<ImportResult>

  /** Check if a local session database exists */
  sessionExists(sessionId: string): boolean
}

/**
 * Notifies the UI about sync events.
 * Electron uses BrowserWindow.webContents.send, Server can use SSE or noop.
 */
export interface SyncNotifier {
  onSessionListChanged(): void
  onPullResult(sourceId: string, sessionId: string | undefined, status: 'success' | 'error', detail: string): void
}

export interface SyncLogger {
  info(message: string): void
  warn(message: string): void
  error(message: string, err?: unknown): void
}

const noop = () => {}

export const NOOP_LOGGER: SyncLogger = { info: noop, warn: noop, error: noop }
