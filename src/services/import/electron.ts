/**
 * ElectronImportAdapter — 包装 window.chatApi 导入相关 IPC
 */

import type { ImportProgress } from '@/types/base'
import type {
  ImportAdapter,
  ImportOptions,
  ImportResult,
  FormatInfo,
  MultiChatEntry,
  PreparedImportSourceResult,
  DemoProgress,
  DemoImportResult,
  IncrementalAnalysis,
  IncrementalImportResult,
  BatchImportItem,
  BatchImportItemResult,
  BatchImportProgress,
} from './types'
import { normalizeImportResult } from './types'

function resolveFilePath(file: File | string): string | null {
  if (typeof file === 'string') return file
  return window.api?.getPathForFile(file) || null
}

async function withImportProgress<T>(
  run: () => Promise<T>,
  onProgress?: (progress: ImportProgress) => void
): Promise<T> {
  const stop = onProgress ? window.chatApi.onImportProgress(onProgress) : undefined
  try {
    return await run()
  } finally {
    stop?.()
  }
}

export class ElectronImportAdapter implements ImportAdapter {
  private activeBatchId: string | null = null

  async importFile(
    file: File | string,
    options?: ImportOptions,
    onProgress?: (p: ImportProgress) => void
  ): Promise<ImportResult> {
    const filePath = resolveFilePath(file)
    if (!filePath) {
      return { success: false, error: 'Cannot get file path in Electron' }
    }

    try {
      const result = await withImportProgress(
        () => (options ? window.chatApi.importWithOptions(filePath, options) : window.chatApi.import(filePath)),
        onProgress
      )
      return normalizeImportResult(result)
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async importBatch(
    items: BatchImportItem[],
    options?: ImportOptions,
    onProgress?: (progress: BatchImportProgress) => void
  ): Promise<BatchImportItemResult[]> {
    const resolvedItems: Array<{ id: string; filePath: string }> = []
    for (const item of items) {
      const filePath = resolveFilePath(item.file)
      if (!filePath) {
        return items.map((candidate) =>
          candidate.id === item.id
            ? { id: candidate.id, status: 'failed' as const, error: 'Cannot get file path in Electron' }
            : { id: candidate.id, status: 'cancelled' as const }
        )
      }
      resolvedItems.push({ id: item.id, filePath })
    }

    const batchId = crypto.randomUUID()
    this.activeBatchId = batchId
    const unlisten = window.chatApi.onImportBatchProgress((event) => {
      if (event.batchId !== batchId) return
      const index = event.batchIndex
      onProgress?.({
        index,
        event: event.batchEvent,
        progress:
          event.batchEvent === 'progress'
            ? {
                stage: event.stage,
                progress: event.percentage,
                message: event.message ?? '',
              }
            : undefined,
        result: event.batchResult,
      })
    })

    try {
      const results = await window.chatApi.importBatch(batchId, resolvedItems, {
        sessionGapThreshold: options?.sessionGapThreshold,
      })
      return results.map((item) => {
        if (item.status === 'cancelled') return { id: item.id, status: 'cancelled' }
        if (item.status === 'failed') {
          return {
            id: item.id,
            status: 'failed',
            error: item.error || item.result?.error || 'error.import_failed',
            result: item.result ? normalizeImportResult(item.result) : undefined,
          }
        }
        return {
          id: item.id,
          status: 'success',
          result: normalizeImportResult(item.result),
        }
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return items.map((item) => ({ id: item.id, status: 'failed', error: message }))
    } finally {
      unlisten()
      if (this.activeBatchId === batchId) this.activeBatchId = null
    }
  }

  cancelActiveImport(): void {
    if (this.activeBatchId) void window.chatApi.cancelImportBatch(this.activeBatchId)
  }

  async detectFormat(file: File | string): Promise<FormatInfo | null> {
    const filePath = resolveFilePath(file)
    if (!filePath) return null
    const result = await window.chatApi.detectFormat(filePath)
    if (!result) return null
    return result
  }

  async scanMultiChatFile(file: File | string): Promise<MultiChatEntry[]> {
    const filePath = resolveFilePath(file)
    if (!filePath) return []
    const result = await window.chatApi.scanMultiChatFile(filePath)
    if (!result.success || !result.chats) return []
    return result.chats
  }

  async prepareImportSource(file: File | string): Promise<PreparedImportSourceResult> {
    const filePath = resolveFilePath(file)
    if (!filePath) return { success: false, error: 'Cannot get file path in Electron' }
    return window.chatApi.prepareImportSource(filePath)
  }

  async importPreparedChat(
    sourceId: string,
    chatId: string,
    onProgress?: (p: ImportProgress) => void,
    options?: ImportOptions
  ): Promise<ImportResult> {
    return normalizeImportResult(
      await withImportProgress(() => window.chatApi.importPreparedChat(sourceId, chatId, options), onProgress)
    )
  }

  async releaseImportSource(sourceId: string): Promise<void> {
    await window.chatApi.releaseImportSource(sourceId)
  }

  getSupportedFormats(): Promise<FormatInfo[]> {
    return window.chatApi.getSupportedFormats()
  }

  async importDemo(
    locale: string,
    onProgress?: (p: DemoProgress) => void,
    options?: ImportOptions
  ): Promise<DemoImportResult> {
    const unlisten = window.chatApi.onDemoProgress((progress) => {
      if (progress.stage === 'downloading' || progress.stage === 'importing') {
        onProgress?.({ stage: progress.stage })
      }
    })

    try {
      const result = await (options ? window.chatApi.importDemo(locale, options) : window.chatApi.importDemo(locale))
      return result
    } finally {
      unlisten()
    }
  }

  async analyzeIncrementalImport(sessionId: string, file: File | string): Promise<IncrementalAnalysis> {
    const filePath = resolveFilePath(file)
    if (!filePath) return { newMessageCount: 0, duplicateCount: 0, totalInFile: 0, error: 'Cannot resolve file path' }
    return window.chatApi.analyzeIncrementalImport(sessionId, filePath)
  }

  async incrementalImport(
    sessionId: string,
    file: File | string,
    onProgress?: (p: ImportProgress) => void
  ): Promise<IncrementalImportResult> {
    const filePath = resolveFilePath(file)
    if (!filePath) return { success: false, newMessageCount: 0, error: 'Cannot resolve file path' }

    return withImportProgress(() => window.chatApi.incrementalImport(sessionId, filePath), onProgress)
  }

  async importDirectory(
    source: File[] | string,
    options?: ImportOptions,
    onProgress?: (p: ImportProgress) => void
  ): Promise<ImportResult> {
    if (typeof source !== 'string') {
      return { success: false, error: 'Expected directory path in Electron mode' }
    }

    try {
      return normalizeImportResult(
        await withImportProgress(() => window.chatApi.importDirectory(source, options), onProgress)
      )
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
}
