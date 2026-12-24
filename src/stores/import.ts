import { defineStore } from 'pinia'
import { computed, reactive, shallowRef } from 'vue'
import { useImportService, type ImportResult } from '@/services'
import { getSessionGapThreshold } from '@/composables/useUiConfig'
import type { ImportProgress } from '@/types/base'
import { useSessionStore } from './session'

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
  const single = shallowRef<{ progress: ImportProgress; sourceId?: string } | null>(null)
  const importProgress = computed(() => single.value?.progress ?? null)
  const isBusy = computed(() => !!single.value || sessions.isBatchImporting || sessions.isMergeImporting)

  async function importSingle(input: SingleImport): Promise<ImportResult> {
    const sourceId = 'sourceId' in input ? input.sourceId : undefined
    if (isBusy.value) {
      if (sourceId !== single.value?.sourceId) await releaseSource(sourceId)
      return { success: false, error: 'error.import_in_progress' }
    }
    // Late callbacks only update their own task, even when a new import has already started.
    const task = reactive({ sourceId, progress: { stage: 'detecting', progress: 0 } as ImportProgress })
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
        await sessions.applyOwnerProfileAfterImport(result.sessionId)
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

  return { isBusy, importProgress, importSingle }
})
