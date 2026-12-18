/**
 * @openchatlab/sync
 *
 * Platform-agnostic data sync engine for ChatLab.
 * Provides config management, data source CRUD, remote discovery,
 * pull engine, and scheduler.
 */

export { NOOP_LOGGER, HTTP_PULL_CONNECTOR_ID, isConnectorSource } from './types'

export type {
  ApiServerConfig,
  ImportSession,
  DataSource,
  ConnectorDataSource,
  ConnectorProvider,
  SyncMode,
  DataSourceUpdatable,
  RemoteSession,
  RemoteSessionDiscoveryPage,
  RemoteSessionDiscoveryResult,
  RemoteSessionDiscoveryQuery,
  FetchParams,
  SyncMeta,
  ImportResult,
  PullSessionResult,
  PullProgress,
  HttpFetcher,
  DataImporter,
  SyncImportOptions,
  SyncNotifier,
  SyncLogger,
} from './types'

export { ConfigManager } from './config-manager'
export { DataSourceManager, normalizeBaseUrl } from './data-source-manager'
export { buildRemoteSessionsUrl, parseRemoteSessionsResponse } from './discovery'
export {
  PullEngine,
  buildPullUrl,
  deriveLocalSessionId,
  deriveConnectorLocalSessionId,
  parseSyncFromFile,
} from './pull-engine'
export type { PullEngineOptions } from './pull-engine'
export { initScheduler, stopAllTimers, stopTimer, reloadTimer } from './scheduler'
export type { SchedulerOptions } from './scheduler'
