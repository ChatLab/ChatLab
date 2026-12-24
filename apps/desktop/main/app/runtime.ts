import * as path from 'node:path'

import { app, shell } from 'electron'

import type { PathProvider } from '@openchatlab/core'
import {
  DatabaseManager,
  createDatabaseManagerAdapter,
  deletePendingDataDirCleanup,
  dismissPendingDataDirCleanupNotice,
  getPendingDataDirCleanups,
  MergeSessionCache,
  importMergedSession,
  createSemanticIndexWorkerRuntimeClient,
  appLogger,
  createContactsService,
  createCrossChatAnalysisService,
  createGlobalInsightService,
  PreferencesManager,
  AIMemoryService,
} from '@openchatlab/node-runtime'
import type { SemanticIndexRuntime } from '@openchatlab/node-runtime'
import { getLoadablePath as getSqliteVecLoadablePath } from 'sqlite-vec'
import type { HttpRouteContext } from '@openchatlab/http-routes'

import { getManager as getAIChatManager, closeAiDatabase } from '../ai/chats'
import { getManager as getAssistantManager, initAssistantManager } from '../ai/assistant/manager'
import { getManager as getSkillManager, initSkillManager } from '../ai/skills/manager'
import { aiLogger } from '../ai/logger'
import { createElectronRunAgentStream } from '../ai/agent-stream-runner'
import { getDesktopLlmRuntimeStores } from '../ai/llm'
import { createExecuteElectronAiTool } from '../ai/tools/debug-executor'
import { assertDesktopDataDirCompatible, getDesktopAppVersion } from '../runtime/compat'
import { resolveDesktopNativeBinding } from '../runtime/native-sqlite'
import { resolveModelDownloadProxyUrl } from '../network/proxy'
import { getDefaultUserDataDir, getDownloadsDir, getUserDataDir } from '../paths/locations'
import { getImportingStatus } from '../api/routes/import'
import { prepareWorkerSessionDelete } from '../worker/workerManager'

import { startInternalServer } from '../internal-api/server'
import { createExternalApi } from '../api'
import { apiLogger } from '../api/logger'
import { ConnectorSyncProvider, ownerProfileService } from '@openchatlab/node-runtime'
import { ElectronFetcher, WorkerImporter, BrowserWindowNotifier } from '../api/adapters'
import { ConfigManager, DataSourceManager, PullEngine, createScheduler } from '@openchatlab/sync'
import { cleanupArchiveImportSources } from '../import/archive-source-runtime'
import { closeWorkerAsync } from '../worker/workerManager'
const syncLogger = {
  info: (msg: string) => apiLogger.info(msg),
  warn: (msg: string) => apiLogger.warn(msg),
  error: (msg: string, err?: unknown) => apiLogger.error(msg, err),
}

export async function createDesktopRuntime(pathProvider: PathProvider) {
  const cleanup: Array<[string, () => unknown]> = []
  let stopping: Promise<void> | undefined
  async function dispose() {
    const failures: unknown[] = []
    for (const [name, release] of cleanup.reverse()) {
      try {
        await release()
      } catch (error) {
        failures.push(error)
        appLogger.error('desktop', 'Failed to close ' + name, error)
      }
    }
    if (failures.length) throw new AggregateError(failures, 'Desktop shutdown incomplete')
  }
  function close() {
    return (stopping ??= dispose())
  }
  try {
    const runtime = assertDesktopDataDirCompatible(pathProvider, getDesktopAppVersion(app.getVersion()))
    const nativeBinding = resolveDesktopNativeBinding()

    const dbManager = new DatabaseManager(pathProvider, { runtime, nativeBinding })
    cleanup.push(['database', () => dbManager.closeAll()], ['AI chat', closeAiDatabase])
    const sessionAdapter = createDatabaseManagerAdapter(dbManager)
    const contactsService = createContactsService({
      adapter: sessionAdapter,
      pathProvider,
      runtimeIdentity: runtime,
      nativeBinding,
    })
    let routesOwnAnalysis = false
    cleanup.push(['contacts', () => (routesOwnAnalysis ? undefined : contactsService.close())])
    const preferencesManager = new PreferencesManager(pathProvider.getSystemDir())
    const globalInsightService = createGlobalInsightService({
      adapter: sessionAdapter,
      pathProvider,
      runtimeIdentity: runtime,
      nativeBinding,
      getExcludedSessionIds: () => preferencesManager.load().ownerExcludedSessionIds,
    })
    cleanup.push(['annual summary', () => (routesOwnAnalysis ? undefined : globalInsightService.close())])
    const crossChatAnalysisService = createCrossChatAnalysisService({
      adapter: sessionAdapter,
      contactsService,
      globalInsightService,
      getExcludedSessionIds: () => preferencesManager.load().ownerExcludedSessionIds,
    })

    const aiDataDir = pathProvider.getAiDataDir()
    const aiMemoryService = new AIMemoryService(aiDataDir, { nativeBinding })
    cleanup.push(['AI memory', () => aiMemoryService.close()])
    try {
      initAssistantManager()
      console.log('[IPC] Assistant manager initialized')
    } catch (error) {
      console.error('[IPC] Failed to initialize assistant manager:', error)
    }

    try {
      initSkillManager()
      console.log('[IPC] Skill manager initialized')
    } catch (error) {
      console.error('[IPC] Failed to initialize skill manager:', error)
    }

    const llmRuntimeStores = getDesktopLlmRuntimeStores(aiDataDir)
    const { llmConfigStore, customProviderStore, customModelStore } = llmRuntimeStores
    appLogger.info('ai-config', 'Shared LLM configuration store initialized', { aiDataDir })

    const mergeCache = new MergeSessionCache(pathProvider, { nativeBinding })
    cleanup.push(['merge cache', () => mergeCache.clear()])
    mergeCache.cleanupOrphans()
    let semanticIndexService: SemanticIndexRuntime | undefined

    // 语义索引 worker client：启动 internal server 时不拉起 worker；状态/构建/检索按需 lazy start。
    try {
      semanticIndexService = createSemanticIndexWorkerRuntimeClient({
        pathProvider,
        runtime,
        nativeBinding,
        sqliteVecLoadablePath: getSqliteVecLoadablePath().replace('app.asar', 'app.asar.unpacked'),
        getModelDownloadProxyUrl: resolveModelDownloadProxyUrl,
        workerEntryUrl: import.meta.url.endsWith('.ts')
          ? undefined
          : new URL('./semantic-index-worker.js', import.meta.url),
      })
    } catch (err) {
      console.warn('[semantic-index] worker client unavailable:', err instanceof Error ? err.message : String(err))
    }

    cleanup.push(
      ['semantic index', () => semanticIndexService?.close()],
      ['DB worker', closeWorkerAsync],
      ['archive sources', cleanupArchiveImportSources]
    )
    const settingsDir = pathProvider.getSettingsDir()
    const configManager = new ConfigManager(settingsDir, syncLogger)
    const api = createExternalApi(configManager)
    const dsManager = new DataSourceManager(settingsDir, syncLogger)
    const connectors = new ConnectorSyncProvider(pathProvider.getSystemDir(), {
      platform: 'desktop',
      appVersion: getDesktopAppVersion(app.getVersion()),
      locale: app.getLocale(),
    })
    const engine = new PullEngine({
      connector: connectors,
      fetcher: new ElectronFetcher(),
      importer: new WorkerImporter(syncLogger),
      notifier: new BrowserWindowNotifier(),
      dsManager,
      logger: syncLogger,
      isImporting: (id) => getImportingStatus(id) || (!!id && !!dbManager.isSessionDeleting(id)),
      onSessionImported: (localSessionId) => {
        const result = ownerProfileService.tryApplyOwnerProfile(sessionAdapter, preferencesManager, localSessionId)
        if (result.applied) {
          syncLogger.info(`[Pull] Applied owner profile to session ${localSessionId}`)
        }
      },
    })

    const scheduler = createScheduler({ dsManager, pullEngine: engine, logger: syncLogger })
    const { reloadTimer, stopTimer } = scheduler
    const ctx: HttpRouteContext = {
      dbManager,
      sessionAdapter,
      pathProvider,
      isSessionBusy: (id) => engine.isPullingSession(id) || getImportingStatus(id),
      beforeDeleteSession: prepareWorkerSessionDelete,
      runtimeIdentity: runtime,
      nativeBinding,
      getVersion: () => getDesktopAppVersion(app.getVersion()),
      mergeSessionCache: mergeCache,
      streamImport: importMergedSession,
      aiDataDir,
      aiChatManager: getAIChatManager(),
      aiMemoryService,
      assistantManager: getAssistantManager(),
      skillManagerCore: getSkillManager(),
      llmConfigStore,
      customProviderStore,
      customModelStore,
      getCurrentAiLogPath: () => aiLogger.getExistingLogPath(),
      automation: {
        connectors,
        dsManager,
        pullEngine: engine,
        reloadTimer,
        stopTimer,
      },
      semanticIndexService,
      contactsService,
      globalInsightService,
      preferencesManager,
      openDirectory: (dirPath) => shell.openPath(dirPath).then(() => {}),
      showInFolder: (filePath) => {
        shell.showItemInFolder(filePath)
        return Promise.resolve()
      },
      downloadsDir: getDownloadsDir(),
      defaultUserDataDir: getDefaultUserDataDir(),
      isCustomDataDir: path.resolve(getUserDataDir()) !== path.resolve(getDefaultUserDataDir()),
      getPendingDataDirCleanups: () => getPendingDataDirCleanups(pathProvider.getSystemDir()),
      dismissPendingDataDirCleanupNotice: (cleanupId) =>
        dismissPendingDataDirCleanupNotice(pathProvider.getSystemDir(), cleanupId),
      deletePendingDataDirCleanup: (cleanupId) => {
        return deletePendingDataDirCleanup(pathProvider.getSystemDir(), pathProvider.getUserDataDir(), cleanupId)
      },
      runAgentStream: createElectronRunAgentStream(llmConfigStore, semanticIndexService, {
        analysisService: crossChatAnalysisService,
        sessionAdapter,
        memoryService: aiMemoryService,
      }),
      executeAiTool: createExecuteElectronAiTool(semanticIndexService),
    }

    const internal = await startInternalServer(ctx)
    routesOwnAnalysis = true
    cleanup.push(
      ['internal HTTP', internal.close],
      ['external HTTP', api.close],
      ['sync', () => engine.stopConnectorPulls()],
      ['scheduler', scheduler.stopAllTimers]
    )
    async function startBackground() {
      await api.autoStart()
      if (!stopping) scheduler.start()
      return api.getStatus().error
    }
    return { api, endpoint: internal.endpoint, startBackground, close }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}
export type DesktopRuntime = Awaited<ReturnType<typeof createDesktopRuntime>>
