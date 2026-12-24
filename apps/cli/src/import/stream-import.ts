/**
 * Server/CLI streaming import — adapter for @openchatlab/node-runtime StreamingImporter.
 *
 * Replaces the old buffered-in-memory approach with the same high-performance
 * streaming pipeline used by Electron (batched transactions, deferred indexes,
 * nickname history, indexes, and format fallback).
 */

import type { DatabaseManager } from '@openchatlab/node-runtime'
import {
  createFileImportDeps,
  IMPORT_IN_PROGRESS_ERROR_KEY,
  runImportWrite,
  memberService,
  resolveDefaultBatchConcurrency,
  analyzeAutoImportFile as sharedAnalyzeAutoImportFile,
  autoImportBatch as sharedAutoImportBatch,
  autoImportFile as sharedAutoImportFile,
  streamingImport,
  analyzeNewImport as sharedAnalyzeNewImport,
  analyzeIncrementalImport as sharedAnalyzeIncremental,
  incrementalImport as sharedIncrementalImport,
} from '@openchatlab/node-runtime'
import type {
  StreamImportResult,
  StreamImportDeps,
  ImportProgressCallback,
  IncrementalImportResult,
  IncrementalAnalyzeResult,
  IncrementalImportDeps,
  ImportOptions,
  AnalyzeNewImportResult,
  AutoImportAnalysisResult,
  AutoImportBatchItemResult,
  AutoImportResult,
} from '@openchatlab/node-runtime'
import {
  detectFormat as parserDetectFormat,
  detectAllFormats,
  getFormatFeatureById,
  getSupportedFormats as parserGetSupportedFormats,
  scanMultiChatFile as parserScanMultiChatFile,
  findEntryFileInDirectory,
  type FormatFeature,
  type MultiChatInfo,
  type ParseProgress,
} from '@openchatlab/parser'
import { existsSync } from 'node:fs'
import * as crypto from 'crypto'

// ==================== Legacy progress interface (for SSE routes) ====================

export interface StreamImportProgress {
  stage: 'detecting' | 'parsing' | 'saving' | 'indexing' | 'done' | 'error'
  progress: number
  message: string
  bytesRead?: number
  totalBytes?: number
  messagesProcessed?: number
}

export interface StreamImportOptions {
  preserveFallbackMultiplicity?: boolean
  formatId?: string
  chatIndex?: number
  sessionGapThreshold?: number
  nativeBinding?: string
  onProgress?: (progress: StreamImportProgress) => void
  /** Fix the target session ID instead of auto-generating one. Used by sync/pull adapters. */
  sessionId?: string
}

type FileFormatOptions = Pick<ImportOptions, 'formatId' | 'chatIndex' | 'preserveFallbackMultiplicity'>

function getFileFormatOptions(options?: StreamImportOptions): FileFormatOptions {
  const formatOptions: FileFormatOptions = {}
  if (options?.formatId) formatOptions.formatId = options.formatId
  if (options?.chatIndex !== undefined) formatOptions.chatIndex = options.chatIndex
  if (options?.preserveFallbackMultiplicity) formatOptions.preserveFallbackMultiplicity = true
  return formatOptions
}

function generateSessionId(): string {
  const ts = Date.now()
  const rand = crypto.randomBytes(4).toString('hex')
  return `chat_${ts}_${rand}`
}

function buildStreamImportDeps(
  dbManager: DatabaseManager,
  onProgress?: ImportProgressCallback,
  sessionGapThreshold?: number
): StreamImportDeps {
  return {
    getDbPath: (id) => dbManager.getDbPath(id),
    openDatabase(sessionId: string) {
      return dbManager.openRawSessionDatabase(sessionId, { create: true, initializeChatTables: true })
    },
    deleteDatabase(sessionId: string) {
      dbManager.deleteSessionDatabaseFiles(sessionId)
    },
    onProgress: onProgress ?? (() => {}),
    postImportHook: (_db, id) => memberService.invalidateMemberMutationCaches(id, dbManager.getCacheDir()),
    generateSessionId,
    sessionGapThreshold,
  }
}

function createProgressAdapter(onProgress?: (progress: StreamImportProgress) => void): ImportProgressCallback {
  if (!onProgress) return () => {}
  return (progress) => onProgress(createProgressAdapterValue(progress))
}

function createProgressAdapterValue(progress: Parameters<ImportProgressCallback>[0]): StreamImportProgress {
  let stage: StreamImportProgress['stage'] = 'parsing'
  let pct = 0
  switch (progress.stage) {
    case 'detecting':
      stage = 'detecting'
      pct = 5
      break
    case 'parsing':
      stage = 'parsing'
      pct = Math.min(Math.round(progress.percentage * 0.7), 70)
      break
    case 'saving':
      stage = 'saving'
      pct = 80
      break
    case 'indexing':
      stage = 'indexing'
      pct = 90
      break
    case 'done':
      stage = 'done'
      pct = 100
      break
    case 'error':
      stage = 'error'
      pct = 0
      break
  }
  return {
    stage,
    progress: pct,
    message: progress.message || '',
    bytesRead: progress.bytesRead,
    totalBytes: progress.totalBytes,
    messagesProcessed: progress.messagesProcessed,
  }
}

function buildFileDeps(dbManager: DatabaseManager, options?: StreamImportOptions) {
  const progress = createProgressAdapter(options?.onProgress)
  return createFileImportDeps({
    listSessionIds: () => dbManager.listSessionCandidateIds(),
    sessionExists: (id) => existsSync(dbManager.getDbPath(id)),
    stream: () => buildStreamImportDeps(dbManager, progress, options?.sessionGapThreshold),
    // Automatic imports used to migrate every candidate during discovery. Upgrade only the chosen write target.
    incremental: buildIncrementalDeps(dbManager, progress, true),
  })
}

/**
 * High-performance streaming import: parse a file and write to DB
 * with batched transactions and deferred indexes.
 */
export async function streamImport(
  dbManager: DatabaseManager,
  filePath: string,
  options?: StreamImportOptions
): Promise<StreamImportResult> {
  return runImportWrite<StreamImportResult>(
    dbManager,
    () =>
      streamingImport(
        filePath,
        buildStreamImportDeps(dbManager, createProgressAdapter(options?.onProgress), options?.sessionGapThreshold),
        getFileFormatOptions(options),
        options?.sessionId
      ),
    () => ({ success: false, error: IMPORT_IN_PROGRESS_ERROR_KEY })
  )
}

export async function autoImport(
  dbManager: DatabaseManager,
  filePath: string,
  options?: StreamImportOptions
): Promise<AutoImportResult> {
  return runImportWrite<AutoImportResult>(
    dbManager,
    () =>
      sharedAutoImportFile(filePath, buildFileDeps(dbManager, options), {
        explicitSessionId: options?.sessionId,
        formatOptions: getFileFormatOptions(options),
      }),
    () => ({ success: false, error: IMPORT_IN_PROGRESS_ERROR_KEY })
  )
}

export interface AutoImportBatchRequest {
  id: string
  filePath: string
  formatId?: string
  chatIndex?: number
  sessionId?: string
}

export interface AutoImportBatchOptions {
  concurrency?: number
  sessionGapThreshold?: number
  signal?: AbortSignal
  onItemStart?: (item: AutoImportBatchRequest, index: number) => void
  onItemProgress?: (item: AutoImportBatchRequest, index: number, progress: StreamImportProgress) => void
  onItemComplete?: (item: AutoImportBatchRequest, index: number, result: AutoImportBatchItemResult) => void
}

export async function autoImportBatch(
  dbManager: DatabaseManager,
  items: AutoImportBatchRequest[],
  options: AutoImportBatchOptions = {}
): Promise<AutoImportBatchItemResult[]> {
  return runImportWrite<AutoImportBatchItemResult[]>(
    dbManager,
    () =>
      sharedAutoImportBatch(
        items.map((item) => ({
          id: item.id,
          filePath: item.filePath,
          options: {
            explicitSessionId: item.sessionId,

            formatOptions: getFileFormatOptions(item),
          },
        })),

        buildFileDeps(dbManager, options),
        {
          concurrency: options.concurrency ?? resolveDefaultBatchConcurrency(items.length),
          signal: options.signal,
          onItemStart: (_item, index) => options.onItemStart?.(items[index], index),
          onItemProgress: (_item, index, progress) =>
            options.onItemProgress?.(items[index], index, createProgressAdapterValue(progress)),
          onItemComplete: (_item, index, result) => options.onItemComplete?.(items[index], index, result),
        }
      ),

    () => items.map((item) => ({ id: item.id, status: 'failed', error: IMPORT_IN_PROGRESS_ERROR_KEY }))
  )
}

export async function analyzeAutoImport(
  dbManager: DatabaseManager,
  filePath: string,
  options?: StreamImportOptions
): Promise<AutoImportAnalysisResult> {
  return sharedAnalyzeAutoImportFile(filePath, buildFileDeps(dbManager, options), {
    explicitSessionId: options?.sessionId,
    formatOptions: getFileFormatOptions(options),
  })
}

// ==================== Incremental import ====================

function buildIncrementalDeps(
  dbManager: DatabaseManager,
  onProgress?: ImportProgressCallback,
  migrateExisting = false
): IncrementalImportDeps {
  return {
    openDatabase(sessionId: string, readonly?: boolean) {
      return dbManager.openRawSessionDatabase(sessionId, { readonly: readonly ?? false, migrateExisting })
    },
    postImportHook(_db, sessionId) {
      // A new roster member can change the overview without advancing MAX(message.id).
      memberService.invalidateMemberMutationCaches(sessionId, dbManager.getCacheDir())
    },
    onProgress: onProgress ?? (() => {}),
  }
}

export async function incrementalImport(
  dbManager: DatabaseManager,
  sessionId: string,
  filePath: string,
  options?: ImportOptions & { onProgress?: ImportProgressCallback }
): Promise<IncrementalImportResult> {
  const { onProgress, ...importOptions } = options ?? {}
  return runImportWrite<IncrementalImportResult>(
    dbManager,
    () => sharedIncrementalImport(sessionId, filePath, buildIncrementalDeps(dbManager, onProgress), importOptions),
    () => ({ success: false, error: IMPORT_IN_PROGRESS_ERROR_KEY, newMessageCount: 0 })
  )
}

export async function analyzeIncrementalImport(
  dbManager: DatabaseManager,
  sessionId: string,
  filePath: string,
  onProgress?: ImportProgressCallback,
  options?: ImportOptions
): Promise<IncrementalAnalyzeResult> {
  return sharedAnalyzeIncremental(sessionId, filePath, buildIncrementalDeps(dbManager, onProgress), options)
}

export async function analyzeNewImport(
  filePath: string,
  onProgress?: ImportProgressCallback,
  options?: FileFormatOptions
): Promise<AnalyzeNewImportResult> {
  return sharedAnalyzeNewImport(filePath, onProgress ?? (() => {}), options)
}

// ==================== Re-exports from parser ====================

export {
  parserDetectFormat as detectFormat,
  detectAllFormats,
  getFormatFeatureById,
  parserGetSupportedFormats as getSupportedFormats,
  parserScanMultiChatFile as scanMultiChatFile,
  findEntryFileInDirectory,
}
export type { FormatFeature, MultiChatInfo, ParseProgress }
export type {
  StreamImportResult,
  IncrementalImportResult,
  IncrementalAnalyzeResult,
  AnalyzeNewImportResult,
  AutoImportAnalysisResult,
  ImportOptions,
  AutoImportResult,
}
