import { PARSER_FORMAT_IDS } from '@openchatlab/parser'
import type { DatabaseManager } from '../database-manager'
import { withDataDirImportLock } from '../import/import-lock'
import { streamingImport } from '../import/streaming-importer'

/** The merge route owns the input and derives the expected length from the reconciled messages. */
export async function importMergedSession(
  manager: DatabaseManager,
  filePath: string,
  options: { expectedMessageCount: number; sessionGapThreshold?: number }
): Promise<{ sessionId: string }> {
  return withDataDirImportLock(manager.getUserDataDir(), async () => {
    const result = await streamingImport(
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
    if (!result.success || !result.sessionId) throw new Error(result.error || 'Merged session import failed')
    try {
      manager.raiseCurrentChatDbCompatibilityGate()
    } catch (error) {
      manager.deleteSessionDatabaseFiles(result.sessionId)
      throw error
    }
    return { sessionId: result.sessionId }
  })
}
