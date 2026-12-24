import { notify } from '../ipc/bridge'
/**
 * Electron-specific implementations of @openchatlab/sync abstractions.
 *
 * ElectronFetcher: uses electron.net.request
 * WorkerImporter: uses worker thread IPC (streamImport / incrementalImport)
 * BrowserWindowNotifier: notifies renderer when imported sessions change
 */

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { net, app } from 'electron'
import { getMainWindow } from '../window/main-window'
import { getTempDir } from '../paths/locations'
import { openDatabase } from '../database/core'
import * as worker from '../worker/workerManager'
import { getPathProvider } from '../paths/provider'
import { assertDesktopDataDirCompatible, getDesktopAppVersion } from '../runtime/compat'
import { IMPORT_IN_PROGRESS_ERROR_KEY } from '@openchatlab/node-runtime'
import type {
  HttpFetcher,
  DataImporter,
  SyncImportOptions,
  SyncNotifier,
  ImportResult,
  FetchParams,
  SyncLogger,
} from '@openchatlab/sync'
import { buildPullUrl, NOOP_LOGGER } from '@openchatlab/sync'

function getTempFilePath(ext: string): string {
  const id = crypto.randomBytes(8).toString('hex')
  return path.join(getTempDir(), `pull-import-${id}${ext}`)
}

// ==================== ElectronFetcher ====================

export class ElectronFetcher implements HttpFetcher {
  async fetchToTempFile(
    baseUrl: string,
    remoteSessionId: string,
    token: string,
    params: FetchParams,
    signal?: AbortSignal
  ): Promise<string> {
    signal?.throwIfAborted()
    const request = net.request(buildPullUrl(baseUrl, remoteSessionId, params))
    if (token) request.setHeader('Authorization', `Bearer ${token}`)
    request.setHeader('Accept', 'application/json')
    const download = Promise.withResolvers<string>()
    let file = ''
    let output: fs.WriteStream | undefined
    const abort = () => {
      download.reject(signal?.reason)
      request.abort()
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      request.on('error', download.reject)
      request.on('response', (response) => {
        if (signal?.aborted) return
        if (response.statusCode !== 200) {
          download.reject(new Error(`HTTP ${response.statusCode}`))
          return
        }
        const contentType = response.headers['content-type']?.[0] ?? ''
        const jsonl = contentType.includes('ndjson') || contentType.includes('jsonl')
        file = getTempFilePath(jsonl ? '.jsonl' : '.json')
        const stream = fs.createWriteStream(file)
        output = stream
        stream.on('error', download.reject)
        stream.once('close', () => download.resolve(file))
        response.on('data', (chunk) => {
          if (!stream.destroyed) stream.write(chunk)
        })
        response.on('end', () => stream.end())
        response.on('error', download.reject)
        response.on('aborted', () => download.reject(new Error('Pull response aborted')))
      })
      request.end()
      return await download.promise
    } catch (error) {
      if (output && !output.closed) {
        const stream = output
        await new Promise<void>((resolve) => {
          stream.once('close', resolve)
          stream.destroy()
        })
      }
      if (file) cleanupTempFile(file)
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
}

function cleanupTempFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  } catch {
    /* ignore */
  }
}

// ==================== WorkerImporter ====================

export class WorkerImporter implements DataImporter {
  private logger: SyncLogger

  constructor(logger?: SyncLogger) {
    this.logger = logger ?? NOOP_LOGGER
  }

  sessionExists(sessionId: string): boolean {
    assertDesktopDataDirCompatible(getPathProvider(), getDesktopAppVersion(app.getVersion()))

    const dbPath = path.join(worker.getDbDirectory(), `${sessionId}.db`)
    if (!fs.existsSync(dbPath)) return false
    // Only a missing file warrants a full pull. Never delete an unreadable or locked database.
    const db = openDatabase(sessionId, true)
    if (!db) return false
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
    if (targetSessionId) return { success: false, newMessageCount: 0, needFullResync: true }
    return this.fullImportFile(tempFile, externalId, options)
  }

  private async incrementalImportFile(
    sessionId: string,
    tempFile: string,
    options?: SyncImportOptions
  ): Promise<ImportResult> {
    this.logger.info(`[Pull] Incremental import to session ${sessionId}`)
    const result = await worker.incrementalImport(sessionId, tempFile, undefined, options)
    if (result.success) {
      this.logger.info(`[Pull] Incremental OK: +${result.newMessageCount} messages`)
      return { success: true, newMessageCount: result.newMessageCount, sessionId }
    }
    if (!result.failure && result.error === 'error.session_not_found' && !this.sessionExists(sessionId)) {
      this.logger.warn(`[Pull] Session ${sessionId} not found, need full resync`)
      return { success: false, newMessageCount: 0, sessionId, needFullResync: true }
    }
    if (result.error === IMPORT_IN_PROGRESS_ERROR_KEY) {
      this.logger.info(`[Pull] Incremental import deferred: another import is in progress`)
      return { success: false, newMessageCount: 0, sessionId, error: result.error, retryable: true }
    }
    this.logger.error(`[Pull] Incremental import failed: ${result.error}`)
    return { success: false, newMessageCount: result.newMessageCount, sessionId, error: result.error }
  }

  private async fullImportFile(
    tempFile: string,
    externalId: string,
    options?: SyncImportOptions
  ): Promise<ImportResult> {
    this.logger.info(`[Pull] First import via streamImport (externalId=${externalId})`)
    const result = await worker.streamImport(tempFile, undefined, options, externalId)
    if (result.success) {
      const msgCount = result.diagnostics?.messagesWritten ?? 0
      this.logger.info(`[Pull] streamImport OK: session=${result.sessionId}, messages=${msgCount}`)
      return { success: true, newMessageCount: msgCount, sessionId: result.sessionId }
    }
    if (result.error === IMPORT_IN_PROGRESS_ERROR_KEY) {
      this.logger.info(`[Pull] Full import deferred: another import is in progress`)
      return { success: false, newMessageCount: 0, error: result.error, retryable: true }
    }
    this.logger.error(`[Pull] streamImport failed: ${result.error}`)
    return { success: false, newMessageCount: 0, error: result.error }
  }
}

// ==================== BrowserWindowNotifier ====================

export class BrowserWindowNotifier implements SyncNotifier {
  onSessionListChanged(): void {
    try {
      const win = getMainWindow()
      if (win) notify(win.webContents, 'api:importCompleted', 'pull')
    } catch {
      /* ignore */
    }
  }

  onPullResult(): void {
    // Pull-result updates are polled through the shared HTTP route.
  }
}
