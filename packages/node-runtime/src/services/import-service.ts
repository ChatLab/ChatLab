import { PARSER_FORMAT_IDS } from '@openchatlab/parser'
import type { DatabaseManager } from '../database-manager'
import { DataDirCompatibilityError } from '../data-dir-compat'
import { ImportInProgressError, withDataDirImportLock } from '../import/import-lock'
import type { AutoImportBatchItemResult } from '../import/auto-import-batch'
import type { AutoImportAnalysisDeps, AutoImportDeps, AutoImportResult } from '../import/auto-importer'
import {
  analyzeIncrementalImport,
  incrementalImport,
  type IncrementalImportDeps,
  type IncrementalImportResult,
} from '../import/incremental-importer'
import {
  analyzeNewImport,
  streamingImport,
  type StreamImportDeps,
  type StreamImportResult,
} from '../import/streaming-importer'
import { removeFailedImport, type ImportCommit, type ImportWriteFailure } from '../import/write-outcome'
import type { PushImportOutcome } from './push-importer'

export interface ImportWriteHost {
  getUserDataDir(): string
  assertCompatible(): void
  raiseCurrentChatDbCompatibilityGate(schemaVersion: number): void
  deleteSessionDatabaseFiles(sessionId: string): void | boolean | Promise<void>
}

type WriteResult = StreamImportResult | IncrementalImportResult | AutoImportResult | PushImportOutcome
type ImportResult = WriteResult | AutoImportBatchItemResult[]

/** The host holds the lock until the dispatched writer and all required cleanup have finished. */
export async function runImportWrite<T extends ImportResult>(
  host: ImportWriteHost,
  execute: () => Promise<T>,
  onBusy?: () => T
): Promise<T> {
  try {
    return await withDataDirImportLock(host.getUserDataDir(), async () => {
      host.assertCompatible()
      const result = await execute()
      const writes: WriteResult[] = Array.isArray(result)
        ? result.flatMap((item) => (item.status !== 'cancelled' && item.result ? [item.result] : []))
        : [result]
      const targets = new Map<string, ImportCommit>()
      let schemaVersion = 0
      for (const { commit } of writes) {
        if (!commit) continue
        schemaVersion = Math.max(schemaVersion, commit.schemaVersion)
        // Later appends in the same batch still belong to the newly created database.
        if (!targets.has(commit.sessionId) || commit.created) targets.set(commit.sessionId, commit)
      }
      if (targets.size === 0) return result
      try {
        host.raiseCurrentChatDbCompatibilityGate(schemaVersion)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const failures = new Map<string, ImportWriteFailure>()
        for (const { sessionId, created } of targets.values()) {
          failures.set(
            sessionId,
            created
              ? await removeFailedImport(sessionId, 'compatibility', async (id) => {
                  await host.deleteSessionDatabaseFiles(id)
                })
              : { sessionId, stage: 'compatibility', state: 'committed' }
          )
        }
        if (error instanceof DataDirCompatibilityError) throw error
        function failedFile(value: AutoImportResult | IncrementalImportResult | StreamImportResult) {
          if (!value.commit) return value
          const failure = failures.get(value.commit.sessionId)!
          const detail = value.error ? value.error + '; ' + message : message
          if (failure.state === 'committed') {
            const failed = { ...value, success: false, error: detail, failure }
            delete failed.commit
            return failed
          }
          return {
            success: false,
            error: detail,
            failure,
            ...('diagnostics' in value && { diagnostics: value.diagnostics }),
          }
        }
        if (Array.isArray(result)) {
          return result.map((item) => {
            if (item.status === 'cancelled' || !item.result?.commit) return item
            const failed = failedFile(item.result)
            return { id: item.id, status: 'failed', error: failed.error, result: failed }
          }) as T
        }
        if ('ok' in result) {
          const failure = failures.get(result.commit!.sessionId)
          const changes = result.ok ? result.result : result.changes
          return {
            ok: false,
            reason: 'import_failed',
            message: result.ok ? message : result.message + '; ' + message,
            failure,
            ...(failure?.state === 'committed' &&
              changes && { changes: { batch: changes.batch, updates: changes.updates } }),
          } as T
        }
        return failedFile(result) as T
      } finally {
        // Strip writer-only facts before crossing the public API boundary.
        for (const write of writes) delete write.commit
      }
      return result
    })
  } catch (error) {
    if (error instanceof ImportInProgressError && onBusy) return onBusy()
    throw error
  }
}

/** Called in the writer process. Each create gets a fresh logger and every parser owns its raw connection. */
export function createFileImportDeps(
  runtime: Pick<AutoImportDeps, 'listSessionIds' | 'sessionExists'> & {
    stream: () => StreamImportDeps
    incremental: IncrementalImportDeps
  }
): AutoImportDeps & AutoImportAnalysisDeps {
  const { incremental } = runtime
  const onProgress = incremental.onProgress
  return {
    listSessionIds: runtime.listSessionIds,
    sessionExists: runtime.sessionExists,
    openReadonly: (id) => incremental.openDatabase(id, true),
    onProgress,
    createSession: (filePath, formatOptions, sessionId, progress = onProgress) =>
      streamingImport(filePath, { ...runtime.stream(), onProgress: progress }, formatOptions, sessionId),
    appendSession: (sessionId, filePath, formatOptions, progress = onProgress, context) =>
      incrementalImport(
        sessionId,
        filePath,
        { ...incremental, onProgress: progress },
        { ...formatOptions, ...context }
      ),
    analyzeCreateSession: (filePath, formatOptions) => analyzeNewImport(filePath, onProgress, formatOptions),
    analyzeAppendSession: (sessionId, filePath, formatOptions, context) =>
      analyzeIncrementalImport(sessionId, filePath, incremental, { ...formatOptions, ...context }),
  }
}

/** The merge route owns the input and derives the expected length from the reconciled messages. */
export async function importMergedSession(
  manager: DatabaseManager,
  filePath: string,
  options: { expectedMessageCount: number; sessionGapThreshold?: number }
): Promise<{ sessionId: string }> {
  const result = await runImportWrite(manager, () =>
    streamingImport(
      filePath,
      {
        getDbPath: (id) => manager.getDbPath(id),
        openDatabase: (id) => manager.openRawSessionDatabase(id, { create: true, initializeChatTables: true }),
        deleteDatabase: (id) => manager.deleteSessionDatabaseFiles(id),
        onProgress: () => {},
        sessionGapThreshold: options.sessionGapThreshold,
        expectedMergedMessageCount: options.expectedMessageCount,
      },
      { formatId: PARSER_FORMAT_IDS.CHATLAB }
    )
  )
  if (!result.success || !result.sessionId) throw new Error(result.error || 'Merged session import failed')
  return { sessionId: result.sessionId }
}
