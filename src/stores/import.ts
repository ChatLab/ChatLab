import { defineStore } from 'pinia'
import { computed, reactive, shallowRef } from 'vue'
import {
  useImportService,
  type ImportResult,
  type IncrementalImportResult,
  type BatchImportItemResult,
  type AutoImportMode,
  type AutoImportCreateReason,
  type AutoImportMatchMethod,
} from '@/services'
import { getSessionGapThreshold } from '@/composables/useUiConfig'
import type { ImportProgress } from '@/types/base'
import type { FileParseInfo } from '@/types/format'
import { useSessionStore } from './session'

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

type BatchInput =
  | { files: Array<File | string> }
  | {
      chats: Array<{ chatId: string; name: string; index?: number }>
      file?: File | string
      sourceId?: string
      abandoned?: () => boolean
    }

interface BatchTask {
  files: BatchFileInfo[]
  cancelRequested: boolean
  abort?: () => void
  sourceId?: string
}

async function executeBatch(task: BatchTask, input: BatchInput) {
  const { sourceId } = task
  const service = useImportService()
  const threshold = getSessionGapThreshold()
  if ('files' in input && service.importBatch) {
    task.abort = () => service.cancelActiveImport?.()
    const results = await service.importBatch(
      input.files.map((file, index) => ({ id: String(index), file })),
      { sessionGapThreshold: threshold },
      ({ index, event, progress, result }) => {
        const file = task.files[index]
        if (!file || !task.abort) return
        if (event === 'start') file.status = 'importing'
        if (progress) file.progress = progress
        if (event === 'complete' && result) task.files[index] = batchFileResult(file, result)
      }
    )
    task.abort = undefined
    // The backend can retract a provisional success during cleanup. Rebuild every row.
    const confirmed = new Map(results.map((item) => [item.id, item]))
    task.files = task.files.map((file, index) => batchFileResult(file, confirmed.get(String(index))))
  } else {
    for (const [index, file] of task.files.entries()) {
      if (task.cancelRequested || ('chats' in input && input.abandoned?.())) {
        file.status = 'cancelled'
        continue
      }
      const source = 'files' in input ? input.files[index] : input.file
      const chat = 'chats' in input ? input.chats[index] : undefined
      file.status = 'importing'
      const onProgress = (progress: ImportProgress) => {
        if (progress.stage !== 'done') file.progress = progress
      }
      // Only the browser adapter can interrupt a serial file. Native Telegram and
      // prepared imports finish the active chat before observing cancellation.
      if (!service.importBatch && !sourceId && source instanceof File) task.abort = () => service.cancelActiveImport?.()
      try {
        const result =
          source !== undefined
            ? await service.importFile(
                source,
                { sessionGapThreshold: threshold, sourceId, chatIndex: chat?.index },
                onProgress
              )
            : await service.importPreparedChat(sourceId!, chat!.chatId, onProgress, {
                sessionGapThreshold: threshold,
              })
        task.files[index] = batchFileResult(
          file,
          result.success
            ? { id: String(index), status: 'success', result }
            : { id: String(index), status: 'failed', error: result.error || 'error.import_failed' }
        )
      } catch (error) {
        task.files[index] = {
          path: file.path,
          name: file.name,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }
      } finally {
        task.abort = undefined
      }
    }
  }
}

function batchFileResult({ path, name }: BatchFileInfo, item?: BatchImportItemResult): BatchFileInfo {
  if (item?.status === 'cancelled') return { path, name, status: 'cancelled' }
  if (item?.status === 'failed') return { path, name, status: 'failed', error: item.error }
  if (!item?.result.success || !item.result.sessionId)
    return { path, name, status: 'failed', error: 'error.import_result_unconfirmed' }
  const { sessionId, importMode, matchedBy, createReason, newMessageCount, duplicateCount } = item.result
  return {
    path,
    name,
    status: 'success',
    sessionId,
    importMode,
    matchedBy,
    createReason,
    newMessageCount,
    duplicateCount,
  }
}

export interface MergeFileInfo {
  path: string
  name: string
  status: 'pending' | 'parsing' | 'done'
  info?: FileParseInfo
}

interface MergeTask {
  stage: 'parsing' | 'merging'
  files: MergeFileInfo[]
  result?: { success: true; sessionId: string } | { success: false; error: string }
}

export type SingleImport =
  | { path: string }
  | { file: File | string; sourceId?: string; formatId?: string; chatIndex?: number }
  | { sourceId: string; chatId: string }
  | { directory: File[] | string }

async function releaseSource(sourceId?: string) {
  if (!sourceId) return
  try {
    await useImportService().releaseImportSource(sourceId)
  } catch {
    // Expiration will collect the source. Cleanup cannot undo a completed import.
  }
}

export const useImportStore = defineStore('import', () => {
  const sessions = useSessionStore()
  /**
   * 导入成功后静默尝试应用平台 owner profile（失败不影响导入流程）
   */
  async function applyOwnerProfileAfterImport(id: string): Promise<void> {
    try {
      // Notify once alongside the final import results, including any new owner.
      await sessions.tryApplyOwnerProfile(id, false)
    } catch (error) {
      console.warn('导入后应用 owner profile 失败:', error)
    }
  }

  const batch = shallowRef<BatchTask | null>(null)
  const batchFiles = computed(() => batch.value?.files ?? [])
  const isBatchImporting = computed(() => !!batch.value)
  const batchImportResult = shallowRef<BatchImportResult | null>(null)
  const batchImportCancelled = computed(() => batch.value?.cancelRequested ?? false)

  function cancelBatchImport() {
    const task = batch.value
    if (!task || task.cancelRequested) return
    task.cancelRequested = true
    task.abort?.()
  }

  function clearBatchImportResult() {
    batchImportResult.value = null
  }

  async function importBatch(input: BatchInput) {
    const sourceId = 'chats' in input ? input.sourceId : undefined
    if (isBusy.value) {
      if (sourceId !== batch.value?.sourceId && sourceId !== single.value?.sourceId) await releaseSource(sourceId)
      return
    }
    const files: BatchFileInfo[] =
      'files' in input
        ? input.files.map((file) => {
            const path = typeof file === 'string' ? file : file.webkitRelativePath || file.name
            return { path, name: path.split(/[\\/]/).pop() || path, status: 'pending' }
          })
        : input.chats.map((chat) => {
            const name = typeof input.file === 'string' ? input.file : input.file?.name
            const path = sourceId ? `source:${sourceId}#${chat.chatId}` : `${name}#${chat.index}`
            return { path, name: chat.name || chat.chatId, status: 'pending' }
          })
    const task: BatchTask = reactive({ files, sourceId, cancelRequested: false })
    clearMergeImportResult()
    batchImportResult.value = null
    batch.value = task
    try {
      await executeBatch(task, input)
    } catch {
      // A lost final response cannot establish that provisional sessions still exist.
      task.files = files.map((file) => batchFileResult(file))
    } finally {
      task.abort = undefined
      await releaseSource(sourceId)
    }

    try {
      const targets = [
        ...new Set(task.files.flatMap((file) => (file.status === 'success' && file.sessionId ? [file.sessionId] : []))),
      ]
      if ('files' in input) {
        for (const id of targets) await applyOwnerProfileAfterImport(id)
      }
      const uncertain = task.files.some((file) => file.error === 'error.import_result_unconfirmed')
      await sessions.refreshSessionData(uncertain ? null : targets)
      const result: BatchImportResult = {
        total: task.files.length,
        success: task.files.filter((file) => file.status === 'success').length,
        failed: task.files.filter((file) => file.status === 'failed').length,
        cancelled: task.files.filter((file) => file.status === 'cancelled').length,
        files: task.files,
      }
      batchImportResult.value = result
      return result
    } finally {
      batch.value = null
    }
  }

  const merge = shallowRef<MergeTask | null>(null)

  async function mergeImportFiles(filePaths: string[]) {
    if (isBusy.value || filePaths.length < 2) return
    const task: MergeTask = reactive({
      stage: 'parsing',
      files: filePaths.map((path) => ({ path, name: path.split(/[\\/]/).pop() || path, status: 'pending' as const })),
    })
    batchImportResult.value = null
    merge.value = task
    try {
      for (const file of task.files) {
        file.status = 'parsing'
        try {
          file.info = await window.mergeApi.parseFileInfo(file.path)
          file.status = 'done'
        } catch (error) {
          throw Error(`${file.name} - ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      task.stage = 'merging'
      const outputName = task.files.find((file) => file.info?.name)?.info?.name || '合并记录'
      const result = await window.mergeApi.mergeFiles({
        filePaths,
        outputName,
        conflictResolutions: [],
        andAnalyze: true,
        sessionGapThreshold: getSessionGapThreshold(),
      })
      if (!result.success || !result.sessionId) throw Error(result.error || 'error.import_result_unconfirmed')
      // A successful execute releases its handles on both sides of the merge facade.
      await sessions.refreshSessionData([result.sessionId])
      task.result = { success: true, sessionId: result.sessionId }
    } catch (error) {
      // Only release handles created by this task. Settings and other clients share the cache.
      await Promise.allSettled(
        task.files.filter((file) => file.info).map((file) => window.mergeApi.clearCache(file.path))
      )
      if (task.stage === 'merging') await sessions.refreshSessionData(null)
      task.result = { success: false, error: error instanceof Error ? error.message : String(error) }
    }
    return task.result
  }

  function clearMergeImportResult() {
    if (merge.value?.result) merge.value = null
  }

  const single = shallowRef<{ progress: ImportProgress; sourceId?: string } | null>(null)
  const importProgress = computed(() => single.value?.progress ?? null)
  const isBusy = computed(() => !!single.value || !!batch.value || (!!merge.value && !merge.value.result))

  async function importSingle(input: SingleImport): Promise<ImportResult> {
    const sourceId = 'sourceId' in input ? input.sourceId : undefined
    if (isBusy.value) {
      if (sourceId !== single.value?.sourceId && sourceId !== batch.value?.sourceId) await releaseSource(sourceId)
      return { success: false, error: 'error.import_in_progress' }
    }
    // Late callbacks only update their own task, even when a new import has already started.
    const task = reactive({ sourceId, progress: { stage: 'detecting', progress: 0 } as ImportProgress })
    clearMergeImportResult()
    batchImportResult.value = null
    single.value = task
    const onProgress = (progress: ImportProgress) => {
      if (progress.stage !== 'done') task.progress = progress
    }
    try {
      const service = useImportService()
      const sessionGapThreshold = getSessionGapThreshold()
      let result: ImportResult
      if ('path' in input) {
        result = await service.importFile(input.path, { sessionGapThreshold }, onProgress)
      } else if ('directory' in input) {
        result = await service.importDirectory(input.directory, { sessionGapThreshold }, onProgress)
      } else if ('chatId' in input) {
        result = await service.importPreparedChat(input.sourceId, input.chatId, onProgress, { sessionGapThreshold })
      } else {
        const { file, ...options } = input
        result = await service.importFile(file, { ...options, sessionGapThreshold }, onProgress)
      }
      if (!result.success || !result.sessionId)
        return { ...result, success: false, error: result.error || 'error.import_failed' }
      if ('path' in input) {
        await applyOwnerProfileAfterImport(result.sessionId)
      }
      await sessions.refreshSessionData([result.sessionId])
      return result
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    } finally {
      await releaseSource(sourceId)
      single.value = null
    }
  }

  // Each confirmation owns its target and upload, independently of the home import controls.
  async function importIncremental(
    sessionId: string,
    file: File | string,
    sourceId?: string,
    onProgress?: (progress: ImportProgress) => void
  ): Promise<IncrementalImportResult> {
    try {
      const result = await useImportService().incrementalImport(sessionId, file, onProgress, sourceId)
      if (result.success) await sessions.refreshSessionData([sessionId])
      return result
    } catch (error) {
      return { success: false, newMessageCount: 0, error: error instanceof Error ? error.message : String(error) }
    } finally {
      await releaseSource(sourceId)
    }
  }

  return {
    isBusy,
    importProgress,
    importSingle,
    importIncremental,
    batchFiles,
    isBatchImporting,
    batchImportCancelled,
    batchImportResult,
    importBatch,
    cancelBatchImport,
    clearBatchImportResult,
    merge,
    mergeImportFiles,
    clearMergeImportResult,
  }
})
