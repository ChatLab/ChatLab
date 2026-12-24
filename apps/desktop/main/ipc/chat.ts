import { appLogger } from '@openchatlab/node-runtime'
import * as worker from '../worker/workerManager'
import {
  PARSER_FORMAT_IDS,
  detectFormat,
  findEntryFileInDirectory,
  getSupportedFormats,
  scanMultiChatFile,
  type ParseProgress,
} from '@openchatlab/parser'
import { replyToPage, type IpcContext } from './types'
import { getArchiveImportSourceManager } from '../import/archive-source-runtime'

export function registerChatHandlers(ctx: IpcContext): void {
  const forwardImportProgress = (send: ReturnType<typeof replyToPage>) => (progress: ParseProgress) => {
    send('chat:importProgress', {
      stage: progress.stage,
      progress: progress.percentage,
      message: progress.message,
      bytesRead: progress.bytesRead,
      totalBytes: progress.totalBytes,
      messagesProcessed: progress.messagesProcessed,
    })
  }

  const finishAutoImport = (
    send: ReturnType<typeof replyToPage>,
    result: Awaited<ReturnType<typeof worker.autoImport>>
  ) => {
    // Local imports return their final targets to the caller. A second unscoped signal
    // would also invalidate unrelated chats and can arrive before the final results.
    if (!result.success) {
      send('chat:importProgress', { stage: 'error', progress: 0, message: result.error })
    }
    return result
  }

  ctx.handleTask('chat:detectFormat', async (_, filePath: string) => {
    try {
      const formatFeature = detectFormat(filePath)
      if (!formatFeature) return null
      return {
        id: formatFeature.id,
        name: formatFeature.name,
        platform: formatFeature.platform,
        multiChat: formatFeature.multiChat || false,
        extensions: formatFeature.extensions,
      }
    } catch {
      return null
    }
  })

  ctx.handleTask('chat:scanMultiChatFile', async (_, filePath: string) => {
    try {
      const chats = await scanMultiChatFile(filePath)
      return { success: true, chats }
    } catch (error) {
      console.error('[IpcMain] Failed to scan multi-chat files:', error)
      return { success: false, error: String(error), chats: [] }
    }
  })

  ctx.handle('chat:getSupportedFormats', async () => {
    return getSupportedFormats().map(({ id, name, platform, extensions, multiChat }) => ({
      id,
      name,
      platform,
      extensions,
      multiChat,
    }))
  })

  ctx.handleTask('chat:prepareImportSource', async (_, filePath: string) => {
    try {
      const source = await getArchiveImportSourceManager().prepareLocalArchive(filePath)
      return { success: true, source }
    } catch (error) {
      return {
        success: false,
        error:
          error && typeof error === 'object' && 'code' in error
            ? String(error.code)
            : error instanceof Error
              ? error.message
              : String(error),
      }
    }
  })

  ctx.handleTask(
    'chat:importPreparedChat',
    async (event, sourceId: string, chatId: string, options?: { sessionGapThreshold?: number }) => {
      const send = replyToPage(event)
      try {
        const result = await getArchiveImportSourceManager().withMaterializedChat(sourceId, chatId, (manifestPath) =>
          worker.autoImport(
            manifestPath,
            forwardImportProgress(send),
            { formatId: PARSER_FORMAT_IDS.GOOGLE_CHAT_NATIVE },
            undefined,
            options?.sessionGapThreshold
          )
        )
        return finishAutoImport(send, result)
      } catch (error) {
        return {
          success: false,
          error:
            error && typeof error === 'object' && 'code' in error
              ? String(error.code)
              : error instanceof Error
                ? error.message
                : String(error),
        }
      }
    }
  )

  ctx.handle('chat:releaseImportSource', async (_, sourceId: string) => {
    await getArchiveImportSourceManager().release(sourceId)
    return { success: true }
  })

  // ==================== 导入 ====================

  ctx.handleTask('chat:import', async (event, filePath: string) => {
    const send = replyToPage(event)
    try {
      send('chat:importProgress', { stage: 'detecting', progress: 5, message: '' })

      const result = await worker.autoImport(filePath, forwardImportProgress(send))
      return finishAutoImport(send, result)
    } catch (error) {
      send('chat:importProgress', { stage: 'error', progress: 0, message: String(error) })
      return { success: false, error: String(error) }
    }
  })

  ctx.handleTask('chat:importDirectory', async (event, dirPath: string, options?: { sessionGapThreshold?: number }) => {
    const send = replyToPage(event)
    try {
      const entryPath = findEntryFileInDirectory(dirPath)
      if (!entryPath) return { success: false, error: 'No recognizable import format found in directory' }

      send('chat:importProgress', { stage: 'detecting', progress: 5, message: '' })

      const result = await worker.autoImport(
        entryPath,
        forwardImportProgress(send),
        undefined,
        undefined,
        options?.sessionGapThreshold
      )
      return finishAutoImport(send, result)
    } catch (error) {
      send('chat:importProgress', { stage: 'error', progress: 0, message: String(error) })
      return { success: false, error: String(error) }
    }
  })

  ctx.handleTask('chat:importWithOptions', async (event, filePath, options) => {
    const send = replyToPage(event)
    try {
      send('chat:importProgress', { stage: 'detecting', progress: 5, message: '' })

      const { sessionGapThreshold, ...formatOptions } = options
      const result = await worker.autoImport(
        filePath,
        forwardImportProgress(send),
        formatOptions,
        undefined,
        typeof sessionGapThreshold === 'number' ? sessionGapThreshold : undefined
      )
      return finishAutoImport(send, result)
    } catch (error) {
      send('chat:importProgress', { stage: 'error', progress: 0, message: String(error) })
      return { success: false, error: String(error) }
    }
  })

  ctx.handleTask(
    'chat:importBatch',
    async (
      event,
      batchId: string,
      items: Array<{ id: string; filePath: string }>,
      options?: { concurrency?: number; sessionGapThreshold?: number }
    ) => {
      const send = replyToPage(event)
      try {
        const results = await worker.autoImportBatch(
          batchId,
          items,
          (progress) => {
            send('chat:importBatchProgress', { batchId, ...progress })
          },
          options
        )
        return results
      } catch (error) {
        appLogger.error('import-batch', 'Desktop batch import failed', error)
        return items.map((item) => ({
          id: item.id,
          status: 'failed' as const,
          error: error instanceof Error ? error.message : String(error),
        }))
      }
    }
  )

  ctx.handle('chat:cancelImportBatch', async (_, batchId: string) => {
    await worker.cancelAutoImportBatch(batchId)
    return { success: true }
  })

  // ==================== 增量导入 ====================

  ctx.handleTask('chat:analyzeIncrementalImport', async (_, sessionId: string, filePath: string) => {
    try {
      const formatFeature = detectFormat(filePath)
      if (!formatFeature)
        return { newMessageCount: 0, duplicateCount: 0, totalInFile: 0, error: 'error.unrecognized_format' }
      return await worker.analyzeIncrementalImport(sessionId, filePath)
    } catch (error) {
      console.error('[IpcMain] Failed to analyze incremental import:', error)
      return { newMessageCount: 0, duplicateCount: 0, totalInFile: 0, error: String(error) }
    }
  })

  ctx.handleTask('chat:incrementalImport', async (event, sessionId: string, filePath: string) => {
    const send = replyToPage(event)
    try {
      send('chat:importProgress', { stage: 'saving', progress: 0, message: '' })

      const result = await worker.incrementalImport(sessionId, filePath, (progress) => {
        send('chat:importProgress', {
          stage: progress.stage,
          progress: progress.percentage,
          message: progress.message,
        })
      })

      return result
    } catch (error) {
      console.error('[IpcMain] Failed to execute incremental import:', error)
      return { success: false, newMessageCount: 0, error: String(error) }
    }
  })
}
