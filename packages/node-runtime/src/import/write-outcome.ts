import type { DatabaseAdapter } from '@openchatlab/core'
import { appLogger } from '../logging/app-logger'

/** Internal facts sent from the writer to the host, including after a failed finalization. */
export interface ImportCommit {
  sessionId: string
  created: boolean
  schemaVersion: number
}

// Success and failures before writing do not need compensation details.
export interface ImportWriteFailure {
  sessionId: string
  stage: 'write' | 'finalize' | 'compatibility'
  state: 'committed' | 'removed' | 'cleanup-failed'
  cleanupError?: string
}

/** Only the creator of a new database may compensate for its failure. */
export async function removeFailedImport(
  sessionId: string,
  stage: ImportWriteFailure['stage'],
  remove: (id: string) => void | Promise<void>
): Promise<ImportWriteFailure> {
  try {
    await remove(sessionId)
    return { sessionId, stage, state: 'removed' }
  } catch (error) {
    appLogger.error('import', 'Failed to remove the new session after an import error', error)
    return {
      sessionId,
      stage,
      state: 'cleanup-failed',
      cleanupError: error instanceof Error ? error.message : String(error),
    }
  }
}

export type PostImportHook = (db: DatabaseAdapter, sessionId: string) => void | Promise<void>

/** Optional cache work must never turn an accepted import into a replay. */
export async function runPostImportHook(hook: PostImportHook | undefined, db: DatabaseAdapter, sessionId: string) {
  try {
    await hook?.(db, sessionId)
  } catch (error) {
    appLogger.warn('import', 'Failed to refresh caches after a committed import', error)
  }
}
