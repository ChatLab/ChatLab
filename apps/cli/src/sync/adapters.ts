/**
 * Server-side implementations of @openchatlab/sync abstractions.
 *
 * NodeFetcher: uses Node.js fetch API
 * DirectImporter: uses DatabaseManager + streamImport/incrementalImport
 * NoopNotifier: placeholder (future: SSE push)
 */

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import type {
  HttpFetcher,
  DataImporter,
  SyncImportOptions,
  SyncNotifier,
  ImportResult,
  FetchParams,
  SyncLogger,
} from '@openchatlab/sync'
import { NOOP_LOGGER } from '@openchatlab/sync'
import { buildPullUrl } from '@openchatlab/sync'
import type { DatabaseManager } from '@openchatlab/node-runtime'
import { getChatLabTempScopeDir, IMPORT_IN_PROGRESS_ERROR_KEY } from '@openchatlab/node-runtime'
import { streamImport, incrementalImport } from '../import/stream-import'

function getTempFilePath(ext: string): string {
  const id = crypto.randomBytes(8).toString('hex')
  return path.join(getChatLabTempScopeDir('sync'), `pull-${id}${ext}`)
}

// ==================== NodeFetcher ====================

export class NodeFetcher implements HttpFetcher {
  async fetchToTempFile(
    baseUrl: string,
    remoteSessionId: string,
    token: string,
    params: FetchParams,
    signal?: AbortSignal
  ): Promise<string> {
    const url = buildPullUrl(baseUrl, remoteSessionId, params)
    const headers: Record<string, string> = {
      Accept: 'application/json',
    }
    if (token) headers['Authorization'] = `Bearer ${token}`

    const timeout = AbortSignal.timeout(120_000)
    const response = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    const contentType = response.headers.get('content-type') || 'application/json'
    const isJsonl = contentType.includes('ndjson') || contentType.includes('jsonl')
    const tempFile = getTempFilePath(isJsonl ? '.jsonl' : '.json')

    const buffer = Buffer.from(await response.arrayBuffer())
    fs.writeFileSync(tempFile, buffer)
    return tempFile
  }
}

// ==================== DirectImporter ====================

export class DirectImporter implements DataImporter {
  private dbManager: DatabaseManager
  private logger: SyncLogger

  constructor(dbManager: DatabaseManager, logger?: SyncLogger) {
    this.dbManager = dbManager
    this.logger = logger ?? NOOP_LOGGER
  }

  sessionExists(sessionId: string): boolean {
    const dbPath = this.dbManager.getDbPath(sessionId)
    if (!fs.existsSync(dbPath)) return false
    // Only a missing file warrants a full pull. Never delete an unreadable or locked database.
    const db = this.dbManager.openRawSessionDatabase(sessionId, { readonly: true })
    try {
      db.prepare('SELECT 1 FROM message LIMIT 0').get()
      return true
    } finally {
      db.close()
    }
  }

  async importFile(
    tempFile: string,
    targetSessionId: string | undefined,
    externalId: string,
    options?: SyncImportOptions
  ): Promise<ImportResult> {
    if (targetSessionId && this.sessionExists(targetSessionId)) {
      return this.incrementalImportFile(targetSessionId, tempFile, options)
    }

    if (targetSessionId) {
      this.logger.info(`[DirectImporter] Session ${targetSessionId} not found locally, need full resync`)
      return { success: false, newMessageCount: 0, needFullResync: true }
    }

    return this.fullImportFile(tempFile, externalId, options)
  }

  private async incrementalImportFile(
    sessionId: string,
    tempFile: string,
    options?: SyncImportOptions
  ): Promise<ImportResult> {
    try {
      this.dbManager.close(sessionId)
      const result = await incrementalImport(this.dbManager, sessionId, tempFile, options)

      if (result.success) {
        const newMessageCount = result.newMessageCount
        const duplicateCount = result.batch?.duplicateCount ?? 0
        this.logger.info(
          `[DirectImporter] Incremental OK: +${newMessageCount} messages (${duplicateCount} duplicates skipped)`
        )
        return { success: true, newMessageCount, sessionId }
      }

      if (!result.failure && result.error === 'error.session_not_found' && !this.sessionExists(sessionId)) {
        return { success: false, newMessageCount: 0, sessionId, needFullResync: true }
      }
      if (result.error === IMPORT_IN_PROGRESS_ERROR_KEY) {
        this.logger.info(`[DirectImporter] Incremental import deferred: another import is in progress`)
        return { success: false, newMessageCount: 0, sessionId, error: result.error, retryable: true }
      }

      return { success: false, newMessageCount: result.newMessageCount, sessionId, error: result.error }
    } catch (err: any) {
      this.logger.error(`[DirectImporter] Incremental import failed`, err)
      return { success: false, newMessageCount: 0, sessionId, error: err.message }
    }
  }

  private async fullImportFile(
    tempFile: string,
    externalId: string,
    options?: SyncImportOptions
  ): Promise<ImportResult> {
    try {
      const result = await streamImport(this.dbManager, tempFile, { ...options, sessionId: externalId })

      if (result.success) {
        const newMessageCount = result.diagnostics?.messagesWritten ?? 0
        this.logger.info(`[DirectImporter] Full import OK: +${newMessageCount} messages`)
        return { success: true, newMessageCount, sessionId: result.sessionId ?? externalId }
      }
      if (result.error === IMPORT_IN_PROGRESS_ERROR_KEY) {
        this.logger.info(`[DirectImporter] Full import deferred: another import is in progress`)
        return { success: false, newMessageCount: 0, error: result.error, retryable: true }
      }

      return { success: false, newMessageCount: 0, error: result.error }
    } catch (err: any) {
      this.logger.error(`[DirectImporter] Full import failed`, err)
      return { success: false, newMessageCount: 0, error: err.message }
    }
  }
}

// ==================== NoopNotifier ====================

const noop = () => {}

export class NoopNotifier implements SyncNotifier {
  onSessionListChanged = noop
  onPullResult = noop
}
