import { autoImportFile, type AutoImportDeps, type AutoImportOptions, type AutoImportResult } from './auto-importer'
import { normalizeBatchConcurrency, runKeyedBatch, type KeyedBatchTaskResult } from './batch-coordinator'
import type { ImportProgressCallback } from './streaming-importer'
import { appLogger } from '../logging/app-logger'

export interface AutoImportBatchItem {
  id: string
  filePath: string
  options?: AutoImportOptions
}

export type AutoImportBatchItemResult =
  | { id: string; status: 'success'; result: AutoImportResult }
  | { id: string; status: 'failed'; error: string; result?: AutoImportResult }
  | { id: string; status: 'cancelled' }

export interface AutoImportBatchOptions {
  concurrency?: number
  signal?: AbortSignal
  onItemStart?: (item: AutoImportBatchItem, index: number) => void
  onItemProgress?: (item: AutoImportBatchItem, index: number, progress: Parameters<ImportProgressCallback>[0]) => void
  onItemComplete?: (item: AutoImportBatchItem, index: number, result: AutoImportBatchItemResult) => void
}

function mapTaskResult(
  item: AutoImportBatchItem,
  result: KeyedBatchTaskResult<AutoImportResult>
): AutoImportBatchItemResult {
  if (result.status === 'cancelled') return { id: item.id, status: 'cancelled' }
  if (result.status === 'failed') return { id: item.id, status: 'failed', error: result.error }
  if (!result.value.success) {
    return {
      id: item.id,
      status: 'failed',
      error: result.value.error ?? 'Import failed',
      result: result.value,
    }
  }
  return { id: item.id, status: 'success', result: result.value }
}

export async function autoImportBatch(
  items: AutoImportBatchItem[],
  deps: AutoImportDeps,
  options: AutoImportBatchOptions = {}
): Promise<AutoImportBatchItemResult[]> {
  if (items.length === 0) return []

  const concurrency = normalizeBatchConcurrency(options.concurrency, items.length)
  appLogger.info('import-batch', 'Batch import started', {
    itemCount: items.length,
    concurrency,
  })
  // Only explicit targets can be queued ahead of time. Each automatic match
  // must see every preceding write, including newly created sessions and changed tails.
  const tasks = items.map((item) => {
    const sessionId = item.options?.explicitSessionId
    return { value: item, key: sessionId ? `session:${sessionId}` : 'auto', exclusive: !sessionId }
  })
  const results = await runKeyedBatch<AutoImportBatchItem, AutoImportResult>(tasks, {
    concurrency,
    signal: options.signal,
    onTaskStart: options.onItemStart,
    onTaskComplete: (item, itemIndex, taskResult) => {
      if (options.onItemComplete) {
        const mapped = mapTaskResult(item, taskResult)
        // Progress can cross IPC or SSE before the host evaluates the batch.
        if (mapped.status !== 'cancelled' && mapped.result?.commit) {
          const result = { ...mapped.result }
          delete result.commit
          options.onItemComplete(item, itemIndex, { ...mapped, result })
        } else options.onItemComplete(item, itemIndex, mapped)
      }
    },
    run: (item, itemIndex) =>
      autoImportFile(
        item.filePath,
        {
          ...deps,
          onProgress: (progress) => options.onItemProgress?.(item, itemIndex, progress),
        },
        item.options
      ),
  })
  const completedResults = results.map((result, index) => mapTaskResult(items[index], result))
  appLogger.info('import-batch', 'Batch import completed', {
    itemCount: items.length,
    successCount: completedResults.filter((result) => result.status === 'success').length,
    failedCount: completedResults.filter((result) => result.status === 'failed').length,
    cancelledCount: completedResults.filter((result) => result.status === 'cancelled').length,
  })
  return completedResults
}
