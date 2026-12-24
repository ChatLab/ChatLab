import * as path from 'node:path'

import { app, shell } from 'electron'

import type { PathProvider } from '@openchatlab/core'
import {
  ConnectorSyncProvider,
  ownerProfileService,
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
import { setCustomDataDir } from '../paths/data-dir-switch'
import { ensureAppDirs, getDefaultUserDataDir, getDownloadsDir, getUserDataDir } from '../paths/locations'
import { getImportingStatus } from '../api/routes/import'
import { hasActiveWrites } from '../worker/workerClient'
import { closeWorkerAsync, prepareWorkerSessionDelete } from '../worker/workerManager'

import { startInternalServer } from '../internal-api/server'
import { createExternalApi } from '../api'
import { apiLogger } from '../api/logger'
import { ElectronFetcher, WorkerImporter, BrowserWindowNotifier } from '../api/adapters'
import { ConfigManager, DataSourceManager, PullEngine, createScheduler } from '@openchatlab/sync'
import { cleanupArchiveImportSources } from '../import/archive-source-runtime'
const syncLogger = {
  info: (msg: string) => apiLogger.info(msg),
  warn: (msg: string) => apiLogger.warn(msg),
  error: (msg: string, err?: unknown) => apiLogger.error(msg, err),
}

// The task includes IPC-side preparation and cleanup around the worker call.
function createDesktopTasks() {
  const active = new Set<Promise<unknown>>()
  let closed = false
  return {
    async run<T>(work: () => Promise<T>) {
      if (closed) throw new Error('Desktop is closing')
      const task = work()
      active.add(task)
      try {
        return await task
      } finally {
        active.delete(task)
      }
    },
    async stop() {
      closed = true
      await Promise.allSettled(active)
    },
  }
}

export async function createDesktopRuntime(pathProvider: PathProvider, flushPreferences: () => Promise<void>) {
  const cleanup: Array<[string, () => unknown]> = []
  const tasks = createDesktopTasks()
  const drain: typeof cleanup = []
  let stopping: Promise<void> | undefined
  async function dispose() {
    const failures: unknown[] = []
    async function releaseOne([name, release]: (typeof cleanup)[number]) {
      try {
        await release()
      } catch (error) {
        failures.push(error)
        appLogger.error('desktop', 'Failed to close ' + name, error)
      }
    }
    await Promise.all(drain.map(releaseOne))
    for (const step of cleanup.reverse()) await releaseOne(step)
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
    } catch (error) {
      appLogger.error('desktop', 'Failed to initialize assistant manager', error)
    }

    try {
      initSkillManager()
    } catch (error) {
      appLogger.error('desktop', 'Failed to initialize skill manager', error)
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
      appLogger.warn('semantic-index', 'Worker client unavailable', err)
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
    let merging = 0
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
      async streamImport(...args) {
        merging++
        try {
          return await importMergedSession(...args)
        } finally {
          merging--
        }
      },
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
      canSetDataDir: !process.env.CHATLAB_DATA_DIR,
      setDataDir: (target, migrate) => {
        const result = setCustomDataDir(target, migrate)
        if (result.success && result.requiresRelaunch === false) ensureAppDirs()
        return result
      },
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

    const internal = await startInternalServer(ctx, () => !!stopping)
    routesOwnAnalysis = true
    drain.push(
      ['scheduler', scheduler.stopAllTimers],
      ['IPC tasks', tasks.stop],
      ['sync', () => engine.stop()],
      [
        'internal HTTP',
        async () => {
          try {
            await flushPreferences()
          } finally {
            await internal.close()
          }
        },
      ],
      ['external HTTP', api.close]
    )
    async function startBackground() {
      await api.autoStart()
      if (!stopping) scheduler.start()
      return api.getStatus().error
    }
    return {
      api,
      tasks,
      hasWrites: () => merging > 0 || hasActiveWrites(),
      endpoint: internal.endpoint,
      startBackground,
      close,
    }
  } catch (error) {
    await close().catch(() => {})
    throw error
  }
}
export type DesktopRuntime = Awaited<ReturnType<typeof createDesktopRuntime>>
