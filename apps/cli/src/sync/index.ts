/**
 * ChatLab Server — Sync module entry point
 *
 * Wires @openchatlab/sync with server-side implementations.
 */

import type { FastifyInstance } from 'fastify'
import type { DatabaseManager, SemanticIndexRuntime } from '@openchatlab/node-runtime'
import {
  appLogger,
  ConnectorSyncProvider,
  PreferencesManager,
  createDatabaseManagerAdapter,
  ownerProfileService,
} from '@openchatlab/node-runtime'
import type { PathProvider } from '@openchatlab/core'
import { DataSourceManager, PullEngine, createScheduler } from '@openchatlab/sync'
import type { SyncLogger } from '@openchatlab/sync'
import { registerAutomationRoutes } from '@openchatlab/http-routes'
import type { AutomationRouteContext } from '@openchatlab/http-routes'
import { NodeFetcher, DirectImporter, NoopNotifier } from './adapters'
import { getVersion } from '../version'

export interface SyncRouteContext {
  automation: AutomationRouteContext
}

const syncLogger: SyncLogger = {
  info: (msg) => appLogger.info('sync', msg),
  warn: (msg) => appLogger.warn('sync', msg),
  error: (msg, err) => appLogger.error('sync', msg, err),
}

let scheduler: ReturnType<typeof createScheduler> | undefined
let pullEngine: PullEngine | null = null

export function initSync(
  server: FastifyInstance,
  dbManager: DatabaseManager,
  pathProvider: PathProvider,
  serverInfo: { port: number; host: string; socket?: string; token: string },
  preferences = new PreferencesManager(pathProvider.getSystemDir()),
  semanticIndexService?: SemanticIndexRuntime
): PullEngine {
  const settingsDir = pathProvider.getSettingsDir()

  const dsManager = new DataSourceManager(settingsDir, syncLogger)

  const fetcher = new NodeFetcher()
  const importer = new DirectImporter(dbManager, syncLogger)
  const notifier = new NoopNotifier()

  const sessionAdapter = createDatabaseManagerAdapter(dbManager)

  const connectors = new ConnectorSyncProvider(pathProvider.getSystemDir(), {
    platform: 'cli-web',
    appVersion: getVersion(),
    locale: Intl.DateTimeFormat().resolvedOptions().locale,
  })
  const engine = new PullEngine({
    isImporting: (id) => !!id && dbManager.isSessionDeleting(id),
    fetcher,
    connector: connectors,
    importer,
    notifier,
    dsManager,
    logger: syncLogger,
    onSessionImported: (localSessionId) => {
      preferences.invalidateCache()
      const result = ownerProfileService.tryApplyOwnerProfile(sessionAdapter, preferences, localSessionId)
      if (result.applied) {
        syncLogger.info(`[Pull] Applied owner profile to session ${localSessionId}`)
      }
    },
  })

  pullEngine = engine
  scheduler = createScheduler({ dsManager, pullEngine: engine, logger: syncLogger })
  registerAutomationRoutes(server, {
    sessionAdapter,
    pathProvider,
    preferencesManager: preferences,
    semanticIndexService,
    isSessionBusy: (id) => engine.isPullingSession(id),
    automation: {
      connectors,
      dsManager,
      pullEngine,
      serverInfo,
      reloadTimer: scheduler.reloadTimer,
      stopTimer: scheduler.stopTimer,
    },
  })

  scheduler.start()
  return engine
}

export async function cleanupSync(): Promise<void> {
  scheduler?.stopAllTimers()
  await pullEngine?.stopConnectorPulls()
  scheduler = undefined
  pullEngine = null
}
