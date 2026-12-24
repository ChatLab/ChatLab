import { defineStore } from 'pinia'
import { ref, computed, reactive } from 'vue'
import type { AnalysisSession, ImportProgress, ChatType } from '@/types/base'
import { useDataService, useImportService, usePlatformService } from '@/services'
import type {
  BatchImportItemResult,
  AutoImportCreateReason,
  AutoImportMatchMethod,
  AutoImportMode,
  ImportDiagnosticsInfo,
} from '@/services'
import { clearSessionTimeState } from '@/composables/useTimeSelect'
import { useLayoutStore } from './layout'
import { IS_ELECTRON } from '@/utils/platform'

/** 侧边栏筛选类型 */
export type SessionFilterType = 'all' | ChatType

/** 侧边栏排序字段 */
export type SessionSortField = 'importedAt' | 'lastMessageTs' | 'messageCount'

/** 排序方向 */
export type SessionSortOrder = 'asc' | 'desc'

export type SessionLoadState = 'idle' | 'loading' | 'ready' | 'error'

/** 迁移信息 */
export interface MigrationInfo {
  version: number
  /** 技术描述（面向开发者） */
  description: string
  /** 用户可读的升级原因（显示在弹窗中） */
  userMessage: string
}

/** 迁移检查结果 */
export interface MigrationCheckResult {
  needsMigration: boolean
  count: number
  currentVersion: number
  pendingMigrations: MigrationInfo[]
}

/** 批量导入文件状态 */
export type BatchFileStatus = 'pending' | 'importing' | 'success' | 'failed' | 'cancelled'

/** 批量导入单个文件信息 */
export interface BatchFileInfo {
  path: string
  name: string
  status: BatchFileStatus
  progress?: ImportProgress
  error?: string
  sessionId?: string
  importMode?: AutoImportMode
  matchedBy?: AutoImportMatchMethod
  createReason?: AutoImportCreateReason
  newMessageCount?: number
  duplicateCount?: number
}

/** 批量导入结果 */
export interface BatchImportResult {
  total: number
  success: number
  failed: number
  cancelled: number
  files: BatchFileInfo[]
}

/** 合并导入文件状态 */
export type MergeFileStatus = 'pending' | 'parsing' | 'done'

/** 合并导入单个文件信息 */
export interface MergeFileInfo {
  path: string
  name: string
  status: MergeFileStatus
  info?: {
    name: string
    format: string
    platform: string
    messageCount: number
    memberCount: number
    fileSize?: number
  }
}

/** 合并导入阶段 */
export type MergeImportStage = 'parsing' | 'merging' | 'done' | 'error'

/** 合并导入结果 */
export interface MergeImportResult {
  success: boolean
  sessionId?: string
  error?: string
}

import { getSessionGapThreshold } from '@/composables/useUiConfig'

/**
 * 会话与导入相关的全局状态
 */
export const useSessionStore = defineStore(
  'session',
  () => {
    // The catalog owns membership and order. A direct link can load an entity before the catalog.
    const sessionsById = reactive(new Map<string, AnalysisSession>())
    const catalogIds = ref<string[]>([])
    const sessions = computed(() => catalogIds.value.map((id) => sessionsById.get(id)!))

    function getSessionById(id: string | null): AnalysisSession | null {
      return id ? (sessionsById.get(id) ?? null) : null
    }

    // Reads never advance these versions. A notification without an ID only wakes mounted consumers.
    const dataVersions = reactive(new Map<string, number>())
    const unknownTargetVersion = ref(0)
    let nextVersion = 0

    function getSessionDataVersion(id: string | null) {
      return id ? Math.max(dataVersions.get(id) ?? 0, unknownTargetVersion.value) : 0
    }

    function invalidateSessionData(ids: readonly string[] | null) {
      const version = ++nextVersion
      if (ids === null) unknownTargetVersion.value = version
      else
        for (const id of new Set(ids)) {
          if (id) dataVersions.set(id, version)
        }
    }

    function refreshSessionData(ids: readonly string[] | null) {
      invalidateSessionData(ids)
      return loadSessions()
    }

    function forgetSession(id: string) {
      detailRequests.delete(id)
      sessionsById.delete(id)
      dataVersions.delete(id)
      clearSessionTimeState(id)
      useLayoutStore().clearSessionRecords(id)
    }

    function mergeSession(data: AnalysisSession) {
      const current = sessionsById.get(data.id)
      if (current) return Object.assign(current, data)
      sessionsById.set(data.id, data)
      return sessionsById.get(data.id)!
    }

    // Keep overrides only for outstanding reads. A null entry marks a confirmed deletion.
    type CatalogChanges = Map<string, Partial<AnalysisSession> | null>
    let catalogChanges: CatalogChanges | undefined
    const detailRequests = new Map<
      string,
      {
        promise: Promise<AnalysisSession | null>
        changes: Partial<AnalysisSession>
        catalog: CatalogChanges | undefined
        superseded: boolean
      }
    >()

    function patchSession(id: string, fields: Partial<AnalysisSession>) {
      const session = sessionsById.get(id)
      if (session) Object.assign(session, fields)
      const pending = detailRequests.get(id)
      if (pending) Object.assign(pending.changes, fields)
      if (catalogChanges && catalogChanges.get(id) !== null) {
        catalogChanges.set(id, { ...catalogChanges.get(id), ...fields })
      }
    }

    function loadSession(id: string): Promise<AnalysisSession | null> {
      const pending = detailRequests.get(id)
      if (pending) return pending.promise

      const catalog = catalogChanges
      const changes: Partial<AnalysisSession> = {}
      const promise: Promise<AnalysisSession | null> = useDataService()
        .getSession(id)
        .then((data) => {
          const request = detailRequests.get(id)
          if (!data || request?.promise !== promise) return null
          if (request.superseded) return getSessionById(id)
          const session = mergeSession({ ...data, ...changes })
          // A catalog already in progress may still contain an older snapshot.
          if (catalog && catalog === catalogChanges) catalog.set(id, session)
          return session
        })
        .finally(() => {
          if (detailRequests.get(id)?.promise === promise) detailRequests.delete(id)
        })
      detailRequests.set(id, { promise, changes, catalog, superseded: false })
      return promise
    }

    // 导入状态
    const isImporting = ref(false)
    const importProgress = ref<ImportProgress | null>(null)
    // 是否初始化完成
    const isInitialized = ref(false)
    const loadState = ref<SessionLoadState>('idle')
    const loadError = ref<string | null>(null)
    let sessionLoadPromise: Promise<void> | null = null
    let sessionRefreshQueued = false

    // 批量导入状态
    const isBatchImporting = ref(false)
    const batchFiles = ref<BatchFileInfo[]>([])
    function refreshBatchSessions() {
      const ids = batchFiles.value.flatMap((file) =>
        file.status === 'success' && file.sessionId ? [file.sessionId] : []
      )
      return refreshSessionData(ids)
    }
    const batchImportCancelled = ref(false)
    const batchImportResult = ref<BatchImportResult | null>(null)

    // 合并导入状态
    const isMergeImporting = ref(false)
    const mergeFiles = ref<MergeFileInfo[]>([])
    const mergeStage = ref<MergeImportStage>('parsing')
    const mergeError = ref<string | null>(null)
    const mergeResult = ref<MergeImportResult | null>(null)

    // 迁移相关状态
    const migrationNeeded = ref(false)
    const migrationCount = ref(0)
    const pendingMigrations = ref<MigrationInfo[]>([])
    const isMigrating = ref(false)

    /**
     * 检查是否需要数据库迁移
     */
    async function checkMigration(): Promise<MigrationCheckResult> {
      if (!IS_ELECTRON) return { needsMigration: false, count: 0, currentVersion: 0, pendingMigrations: [] }
      try {
        const result = await window.chatApi.checkMigration()
        migrationNeeded.value = result.needsMigration
        migrationCount.value = result.count
        pendingMigrations.value = result.pendingMigrations || []
        return result
      } catch (error) {
        console.error('检查迁移失败:', error)
        return { needsMigration: false, count: 0, currentVersion: 0, pendingMigrations: [] }
      }
    }

    /**
     * 执行数据库迁移
     */
    async function runMigration(): Promise<{ success: boolean; error?: string }> {
      isMigrating.value = true
      try {
        const result = await window.chatApi.runMigration()
        if (result.success) {
          migrationNeeded.value = false
          migrationCount.value = 0
        }
        return result
      } catch (error) {
        console.error('执行迁移失败:', error)
        return { success: false, error: String(error) }
      } finally {
        isMigrating.value = false
      }
    }

    /**
     * 从数据库加载会话列表
     */
    async function requestSessionCatalog(): Promise<void> {
      loadState.value = 'loading'
      loadError.value = null
      const changes: CatalogChanges = new Map()
      catalogChanges = changes
      try {
        const list = await useDataService().getSessions()
        const ids = new Set<string>()
        for (const item of list) {
          const fields = changes.get(item.id)
          if (fields === null) continue
          ids.add(item.id)
          // Keep sharing the pending request, but ignore any snapshot older than this catalog.
          const detail = detailRequests.get(item.id)
          if (detail && detail.catalog !== changes) detail.superseded = true
          mergeSession(fields ? { ...item, ...fields } : item)
        }
        // Only a previously listed chat can disappear from the catalog. A direct link may arrive first.
        for (const id of catalogIds.value) {
          if (ids.has(id)) continue
          if (changes.get(id)) {
            ids.add(id)
          } else {
            forgetSession(id)
          }
        }
        catalogIds.value = [...ids]
        isInitialized.value = true
        loadState.value = 'ready'
      } catch (error) {
        loadState.value = 'error'
        loadError.value = error instanceof Error ? error.message : String(error)
        throw error
      } finally {
        catalogChanges = undefined
      }
    }

    async function drainSessionRefreshQueue(): Promise<void> {
      let finalError: unknown = null
      let finalRequestFailed = false

      do {
        // 活动请求期间的多次刷新只合并为一次后续请求，避免旧快照吞掉数据变更后的刷新。
        sessionRefreshQueued = false
        try {
          await requestSessionCatalog()
          finalError = null
          finalRequestFailed = false
        } catch (error) {
          finalError = error
          finalRequestFailed = true
        }
      } while (sessionRefreshQueued)

      sessionLoadPromise = null
      if (finalRequestFailed) throw finalError
    }

    async function loadSessions(options: { throwOnError?: boolean } = {}) {
      if (sessionLoadPromise) {
        sessionRefreshQueued = true
      } else {
        sessionLoadPromise = drainSessionRefreshQueue()
      }

      try {
        await sessionLoadPromise
      } catch (error) {
        console.error('加载会话列表失败:', error)
        if (options.throwOnError) {
          isInitialized.value = false
          throw error
        }
        isInitialized.value = true
      }
    }

    /**
     * 选择文件并导入
     */
    async function importFile(): Promise<{
      success: boolean
      sessionId?: string
      error?: string
      importMode?: AutoImportMode
      matchedBy?: AutoImportMatchMethod
      createReason?: AutoImportCreateReason
      newMessageCount?: number
      duplicateCount?: number
    }> {
      try {
        const dialogResult = await usePlatformService().showOpenDialog({
          properties: ['openFile'],
          filters: [
            { name: 'Chat Files', extensions: ['json', 'jsonl', 'txt'] },
            { name: 'All Files', extensions: ['*'] },
          ],
        })
        if (dialogResult.canceled || dialogResult.filePaths.length === 0) {
          return { success: false, error: 'error.no_file_selected' }
        }
        return await importFileFromPath(dialogResult.filePaths[0])
      } catch (error) {
        return { success: false, error: String(error) }
      }
    }

    /**
     * 从指定路径执行导入（支持拖拽）
     */
    async function importFileFromPath(filePath: string): Promise<{
      success: boolean
      sessionId?: string
      error?: string
      diagnostics?: ImportDiagnosticsInfo
      importMode?: AutoImportMode
      matchedBy?: AutoImportMatchMethod
      createReason?: AutoImportCreateReason
      newMessageCount?: number
      duplicateCount?: number
    }> {
      try {
        isImporting.value = true
        importProgress.value = {
          stage: 'detecting',
          progress: 0,
          message: '',
        }

        const queue: ImportProgress[] = []
        let isProcessing = false
        let currentStage = 'reading'
        let lastStageTime = Date.now()
        const MIN_STAGE_TIME = 1000

        const processQueue = async () => {
          if (isProcessing) return
          isProcessing = true

          while (queue.length > 0) {
            const next = queue[0]

            if (next.stage !== currentStage) {
              const elapsed = Date.now() - lastStageTime
              if (elapsed < MIN_STAGE_TIME) {
                await new Promise((resolve) => setTimeout(resolve, MIN_STAGE_TIME - elapsed))
              }
              currentStage = next.stage
              lastStageTime = Date.now()
            }

            importProgress.value = queue.shift()!
          }
          isProcessing = false
        }

        const importResult = await useImportService().importFile(
          filePath,
          { sessionGapThreshold: getSessionGapThreshold() },
          (progress) => {
            if (progress.stage === 'done') return
            queue.push(progress)
            processQueue()
          }
        )

        while (queue.length > 0 || isProcessing) {
          await new Promise((resolve) => setTimeout(resolve, 100))
        }

        const elapsed = Date.now() - lastStageTime
        if (elapsed < MIN_STAGE_TIME) {
          await new Promise((resolve) => setTimeout(resolve, MIN_STAGE_TIME - elapsed))
        }

        if (importProgress.value) {
          importProgress.value.progress = 100
        }
        await new Promise((resolve) => setTimeout(resolve, 300))

        if (importResult.success && importResult.sessionId) {
          await applyOwnerProfileAfterImport(importResult.sessionId)
          await refreshSessionData([importResult.sessionId])

          return {
            success: true,
            sessionId: importResult.sessionId,
            diagnostics: importResult.diagnostics,
            importMode: importResult.importMode,
            matchedBy: importResult.matchedBy,
            createReason: importResult.createReason,
            newMessageCount: importResult.newMessageCount,
            duplicateCount: importResult.duplicateCount,
          }
        } else {
          return {
            success: false,
            error: importResult.error || 'error.import_failed',
            diagnostics: importResult.diagnostics,
          }
        }
      } catch (error) {
        return { success: false, error: String(error) }
      } finally {
        isImporting.value = false
        setTimeout(() => {
          importProgress.value = null
        }, 500)
      }
    }

    /**
     * 批量导入多个文件（串行执行）
     */
    async function importFiles(sources: Array<File | string>): Promise<BatchImportResult> {
      if (sources.length === 0) {
        return { total: 0, success: 0, failed: 0, cancelled: 0, files: [] }
      }

      const importSources = sources.map((source) => {
        if (typeof source === 'string') {
          return {
            source,
            path: source,
            name: source.split('/').pop() || source.split('\\').pop() || source,
          }
        }

        return {
          source,
          path: source.webkitRelativePath || source.name,
          name: source.name,
        }
      })

      // 初始化批量导入状态
      isBatchImporting.value = true
      batchImportCancelled.value = false
      batchImportResult.value = null

      // 初始化文件列表
      batchFiles.value = importSources.map(({ path, name }) => ({
        path,
        name,
        status: 'pending' as BatchFileStatus,
      }))

      const importService = useImportService()
      if (importService.importBatch) {
        function setBatchResult(index: number, result: BatchImportItemResult) {
          const { path, name } = importSources[index]
          const file: BatchFileInfo = { path, name, status: result.status }
          if (result.status === 'success') {
            file.sessionId = result.result.sessionId
            file.importMode = result.result.importMode
            file.matchedBy = result.result.matchedBy
            file.createReason = result.result.createReason
            file.newMessageCount = result.result.newMessageCount
            file.duplicateCount = result.result.duplicateCount
          } else if (result.status === 'failed') {
            file.error = result.error
          }
          batchFiles.value[index] = file
        }
        const results = await importService.importBatch(
          importSources.map(({ source }, index) => ({ id: String(index), file: source })),
          { sessionGapThreshold: getSessionGapThreshold() },
          ({ index, event, progress, result }) => {
            const file = batchFiles.value[index]
            if (!file) return
            if (event === 'start') file.status = 'importing'
            if (progress) file.progress = progress
            if (event === 'complete' && result) setBatchResult(index, result)
          }
        )

        // Final results replace provisional fields, including links to sessions removed during cleanup.
        results.forEach((result, index) => setBatchResult(index, result))

        const successfulSessionIds = results.flatMap((result) =>
          result.status === 'success' && result.result.sessionId ? [result.result.sessionId] : []
        )
        for (const sessionId of successfulSessionIds) await applyOwnerProfileAfterImport(sessionId)
        await refreshSessionData(successfulSessionIds)

        const result: BatchImportResult = {
          total: sources.length,
          success: results.filter((item) => item.status === 'success').length,
          failed: results.filter((item) => item.status === 'failed').length,
          cancelled: results.filter((item) => item.status === 'cancelled').length,
          files: [...batchFiles.value],
        }
        batchImportResult.value = result
        isBatchImporting.value = false
        return result
      }

      let successCount = 0
      let failedCount = 0
      let cancelledCount = 0

      // 辅助函数：标记剩余文件为已取消
      const markRemainingAsCancelled = (startIndex: number) => {
        for (let j = startIndex; j < batchFiles.value.length; j++) {
          if (batchFiles.value[j].status === 'pending') {
            batchFiles.value[j].status = 'cancelled'
            cancelledCount++
          }
        }
      }

      // 串行导入每个文件
      for (let i = 0; i < batchFiles.value.length; i++) {
        // 检查是否已取消
        if (batchImportCancelled.value) {
          markRemainingAsCancelled(i)
          break
        }

        const file = batchFiles.value[i]
        file.status = 'importing'
        file.progress = {
          stage: 'detecting',
          progress: 0,
          message: '',
        }

        try {
          // 进度队列控制（复用单文件导入的逻辑）
          const queue: ImportProgress[] = []
          let isProcessing = false
          let currentStage = 'reading'
          let lastStageTime = Date.now()
          const MIN_STAGE_TIME = 300 // 批量导入时缩短阶段显示时间

          const processQueue = async () => {
            if (isProcessing) return
            isProcessing = true

            while (queue.length > 0) {
              // 在进度处理中也检查取消状态，加快响应
              if (batchImportCancelled.value) {
                queue.length = 0
                break
              }

              const next = queue[0]

              if (next.stage !== currentStage) {
                const elapsed = Date.now() - lastStageTime
                if (elapsed < MIN_STAGE_TIME) {
                  await new Promise((resolve) => setTimeout(resolve, MIN_STAGE_TIME - elapsed))
                }
                currentStage = next.stage
                lastStageTime = Date.now()
              }

              file.progress = queue.shift()!
            }
            isProcessing = false
          }

          const importResult = await useImportService().importFile(
            importSources[i].source,
            { sessionGapThreshold: getSessionGapThreshold() },
            (progress) => {
              if (progress.stage === 'done') return
              queue.push(progress)
              processQueue()
            }
          )

          // 等待进度队列处理完成（但如果已取消则快速跳过）
          let waitCount = 0
          while ((queue.length > 0 || isProcessing) && !batchImportCancelled.value && waitCount < 100) {
            await new Promise((resolve) => setTimeout(resolve, 30))
            waitCount++
          }

          // 当前文件导入完成后立即检查取消状态
          if (batchImportCancelled.value) {
            // 当前文件已经导入完成，记录其结果
            if (importResult.success && importResult.sessionId) {
              file.status = 'success'
              file.sessionId = importResult.sessionId
              file.importMode = importResult.importMode
              file.matchedBy = importResult.matchedBy
              file.createReason = importResult.createReason
              file.newMessageCount = importResult.newMessageCount
              file.duplicateCount = importResult.duplicateCount
              successCount++

              await applyOwnerProfileAfterImport(importResult.sessionId)
            } else {
              file.status = 'failed'
              file.error = importResult.error || 'error.import_failed'
              failedCount++
            }
            // 标记剩余文件为取消
            markRemainingAsCancelled(i + 1)
            break
          }

          if (importResult.success && importResult.sessionId) {
            file.status = 'success'
            file.sessionId = importResult.sessionId
            file.importMode = importResult.importMode
            file.matchedBy = importResult.matchedBy
            file.createReason = importResult.createReason
            file.newMessageCount = importResult.newMessageCount
            file.duplicateCount = importResult.duplicateCount
            successCount++

            await applyOwnerProfileAfterImport(importResult.sessionId)
          } else {
            file.status = 'failed'
            file.error = importResult.error || 'error.import_failed'
            failedCount++
          }
        } catch (error) {
          file.status = 'failed'
          file.error = String(error)
          failedCount++
        }
      }

      await refreshBatchSessions()

      // 生成结果
      const result: BatchImportResult = {
        total: sources.length,
        success: successCount,
        failed: failedCount,
        cancelled: cancelledCount,
        files: [...batchFiles.value],
      }

      batchImportResult.value = result
      isBatchImporting.value = false

      return result
    }

    /**
     * 取消批量导入（跳过剩余文件）
     */
    function cancelBatchImport() {
      batchImportCancelled.value = true
      useImportService().cancelActiveImport?.()
    }

    /**
     * 清除批量导入结果（用于关闭摘要后重置状态）
     */
    function clearBatchImportResult() {
      batchImportResult.value = null
      batchFiles.value = []
    }

    /**
     * 合并导入多个文件为一个会话
     */
    async function mergeImportFiles(filePaths: string[]): Promise<MergeImportResult> {
      if (filePaths.length < 2) {
        return { success: false, error: '合并导入至少需要2个文件' }
      }

      // 阶段最小显示时间（和单文件导入保持一致）
      const MIN_STAGE_TIME = 800

      isMergeImporting.value = true
      mergeError.value = null
      mergeResult.value = null
      mergeStage.value = 'parsing'

      // 初始化文件列表
      mergeFiles.value = filePaths.map((path) => ({
        path,
        name: path.split('/').pop() || path.split('\\').pop() || path,
        status: 'pending' as MergeFileStatus,
      }))

      let stageStartTime = Date.now()

      try {
        // 阶段1：串行解析所有文件
        for (let i = 0; i < mergeFiles.value.length; i++) {
          const file = mergeFiles.value[i]
          const fileStartTime = Date.now()
          file.status = 'parsing'

          try {
            const info = await window.mergeApi.parseFileInfo(file.path)
            file.info = info

            // 确保每个文件的解析状态至少显示一定时间
            const elapsed = Date.now() - fileStartTime
            const minFileTime = Math.max(300, MIN_STAGE_TIME / filePaths.length)
            if (elapsed < minFileTime) {
              await new Promise((resolve) => setTimeout(resolve, minFileTime - elapsed))
            }

            file.status = 'done'
          } catch (err) {
            throw new Error(`解析文件失败: ${file.name} - ${err instanceof Error ? err.message : String(err)}`)
          }
        }

        // 确保解析阶段至少显示 MIN_STAGE_TIME
        const parsingElapsed = Date.now() - stageStartTime
        if (parsingElapsed < MIN_STAGE_TIME) {
          await new Promise((resolve) => setTimeout(resolve, MIN_STAGE_TIME - parsingElapsed))
        }

        // 阶段2：执行合并
        stageStartTime = Date.now()
        mergeStage.value = 'merging'

        // 智能命名：如果所有文件群名相同则用该名，否则用第一个文件的群名
        const names = mergeFiles.value.map((f) => f.info?.name).filter(Boolean)
        const uniqueNames = [...new Set(names)]
        const outputName = uniqueNames.length === 1 ? uniqueNames[0]! : names[0] || '合并记录'

        const result = await window.mergeApi.mergeFiles({
          filePaths,
          outputName,
          conflictResolutions: [], // 默认 keepBoth（保留所有消息）
          andAnalyze: true, // 合并后创建会话
          sessionGapThreshold: getSessionGapThreshold(),
        })

        if (!result.success) {
          throw new Error(result.error || '合并失败')
        }

        // 清理缓存
        await window.mergeApi.clearCache()

        // 确保合并阶段至少显示 MIN_STAGE_TIME
        const mergingElapsed = Date.now() - stageStartTime
        if (mergingElapsed < MIN_STAGE_TIME) {
          await new Promise((resolve) => setTimeout(resolve, MIN_STAGE_TIME - mergingElapsed))
        }

        mergeStage.value = 'done'
        mergeResult.value = { success: true, sessionId: result.sessionId }

        // 刷新会话列表
        await loadSessions()

        return { success: true, sessionId: result.sessionId }
      } catch (err) {
        mergeStage.value = 'error'
        const errorMessage = err instanceof Error ? err.message : String(err)
        mergeError.value = errorMessage
        mergeResult.value = { success: false, error: errorMessage }
        // 清理缓存
        await window.mergeApi.clearCache()
        return { success: false, error: errorMessage }
      }
    }

    /**
     * 清除合并导入结果
     */
    function clearMergeImportResult() {
      isMergeImporting.value = false
      mergeFiles.value = []
      mergeResult.value = null
      mergeError.value = null
    }

    function handleSessionDeleted(id: string) {
      catalogChanges?.set(id, null)
      catalogIds.value = catalogIds.value.filter((sessionId) => sessionId !== id)
      forgetSession(id)
      return loadSessions()
    }

    /**
     * 删除会话
     */
    async function deleteSession(id: string): Promise<boolean> {
      try {
        const success = await useDataService().deleteSession(id)
        if (success) {
          await handleSessionDeleted(id)
        }
        return success
      } catch (error) {
        console.error('删除会话失败:', error)
        return false
      }
    }

    /**
     * 重命名会话
     */
    async function renameSession(id: string, newName: string): Promise<boolean> {
      try {
        const success = await useDataService().renameSession(id, newName)
        if (success) patchSession(id, { name: newName })
        return success
      } catch (error) {
        console.error('重命名会话失败:', error)
        return false
      }
    }

    /**
     * 更新会话的所有者
     */
    async function updateSessionOwnerId(id: string, ownerId: string | null): Promise<boolean> {
      try {
        const success = await useDataService().updateSessionOwnerId(id, ownerId)
        if (success) {
          patchSession(id, {
            ownerId,
            ownerName: null,
            ownerStatus: ownerId ? 'unresolved' : 'missing',
            ...(ownerId ? { ownerExcluded: false } : {}),
          })
          invalidateSessionData([id])
        }
        return success
      } catch (error) {
        console.error('更新会话所有者失败:', error)
        return false
      }
    }

    /**
     * 手动选择"我是谁"：写入当前会话 owner，更新平台 owner profile，
     * 并批量应用到同平台其他未设置 owner 的会话
     */
    async function setOwnerAndApplyProfile(id: string, ownerPlatformId: string) {
      const result = await useDataService().setOwnerAndApplyProfile(id, ownerPlatformId)
      const affectedIds = [id, ...result.updatedSessionIds]
      for (const sessionId of affectedIds) {
        const ownerId = result.updatedSessionOwnerIds[sessionId] ?? result.ownerId
        patchSession(sessionId, { ownerId, ownerName: ownerId, ownerStatus: 'resolved', ownerExcluded: false })
      }
      invalidateSessionData(affectedIds)
      return result
    }

    /**
     * 尝试用已保存的平台 owner profile 自动补全会话 owner（唯一匹配才写入）
     */
    async function tryApplyOwnerProfile(id: string, notify = true) {
      const result = await useDataService().tryApplyOwnerProfile(id)
      if (result.applied && result.ownerId) {
        patchSession(id, {
          ownerId: result.ownerId,
          ownerName: result.ownerId,
          ownerStatus: 'resolved',
          ownerExcluded: false,
        })
        if (notify) invalidateSessionData([id])
      }
      return result
    }

    /**
     * 用户确认当前对话中没有自己：排除个人统计与自动 owner 补全
     */
    async function excludeOwnerSession(id: string): Promise<boolean> {
      const success = await useDataService().excludeOwnerSession(id)
      if (success) {
        patchSession(id, { ownerExcluded: true })
        invalidateSessionData([id])
      }
      return success
    }

    /**
     * 导入成功后静默尝试应用平台 owner profile（失败不影响导入流程）
     */
    async function applyOwnerProfileAfterImport(id: string): Promise<void> {
      try {
        // Notify once alongside the final import results, including any new owner.
        await tryApplyOwnerProfile(id, false)
      } catch (error) {
        console.warn('导入后应用 owner profile 失败:', error)
      }
    }

    // 置顶会话 ID 列表
    const pinnedSessionIds = ref<string[]>([])

    // 侧边栏筛选/排序状态
    const filterType = ref<SessionFilterType>('all')
    const sortField = ref<SessionSortField>('importedAt')
    const sortOrder = ref<SessionSortOrder>('desc')

    // 排序后的会话列表（含筛选 + 排序 + 置顶）
    const sortedSessions = computed(() => {
      // 1. 筛选
      let filtered = sessions.value
      if (filterType.value !== 'all') {
        filtered = filtered.filter((s) => s.type === filterType.value)
      }

      // 2. 建立置顶索引映射
      const pinIndexMap = new Map(pinnedSessionIds.value.map((id, index) => [id, index]))
      const dir = sortOrder.value === 'desc' ? -1 : 1

      return [...filtered].sort((a, b) => {
        const aPinIndex = pinIndexMap.get(a.id)
        const bPinIndex = pinIndexMap.get(b.id)
        const aPinned = aPinIndex !== undefined
        const bPinned = bPinIndex !== undefined

        // 两个都置顶：后置顶的（index 大的）排前面
        if (aPinned && bPinned) {
          return bPinIndex! - aPinIndex!
        }
        // 只有一个置顶：置顶的排前面
        if (aPinned && !bPinned) return -1
        if (!aPinned && bPinned) return 1

        // 都不置顶：按用户选择的字段排序
        const field = sortField.value
        const aVal = a[field] ?? 0
        const bVal = b[field] ?? 0
        if (aVal !== bVal) return (aVal - bVal) * dir
        return 0
      })
    })

    /**
     * 切换会话置顶状态
     */
    function togglePinSession(id: string) {
      const index = pinnedSessionIds.value.indexOf(id)
      if (index !== -1) {
        pinnedSessionIds.value.splice(index, 1)
      } else {
        pinnedSessionIds.value.push(id)
      }
    }

    /**
     * 检查会话是否已置顶
     */
    function isPinned(id: string): boolean {
      return pinnedSessionIds.value.includes(id)
    }

    return {
      sessionsById,
      catalogIds,
      sessions,
      sortedSessions,
      getSessionById,
      getSessionDataVersion,
      invalidateSessionData,
      refreshSessionData,
      loadSession,
      pinnedSessionIds,
      filterType,
      sortField,
      sortOrder,
      isImporting,
      importProgress,
      isInitialized,
      loadState,
      loadError,
      // 迁移相关
      migrationNeeded,
      migrationCount,
      pendingMigrations,
      isMigrating,
      checkMigration,
      runMigration,
      // 会话操作
      loadSessions,
      importFile,
      importFileFromPath,
      deleteSession,
      handleSessionDeleted,
      renameSession,
      updateSessionOwnerId,
      setOwnerAndApplyProfile,
      tryApplyOwnerProfile,
      excludeOwnerSession,
      togglePinSession,
      isPinned,
      // 批量导入
      isBatchImporting,
      batchFiles,
      refreshBatchSessions,
      batchImportCancelled,
      batchImportResult,
      importFiles,
      cancelBatchImport,
      clearBatchImportResult,
      // 合并导入
      isMergeImporting,
      mergeFiles,
      mergeStage,
      mergeError,
      mergeResult,
      mergeImportFiles,
      clearMergeImportResult,
    }
  },
  {
    persist: {
      pick: ['filterType', 'sortField', 'sortOrder'],
      storage: localStorage,
    },
    backendPersist: {
      pick: ['pinnedSessionIds'],
    },
  }
)
