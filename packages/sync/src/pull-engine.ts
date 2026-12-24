/**
 * @openchatlab/sync — Pull engine
 *
 * Core paginated pull loop extracted from electron/main/api/pullScheduler.ts.
 * All platform-specific dependencies are injected via HttpFetcher, DataImporter, and SyncNotifier.
 */

import * as fs from 'fs'
import * as crypto from 'crypto'
import { isConnectorSource, NOOP_LOGGER } from './types'
import type {
  DataSource,
  ConnectorDataSource,
  HttpDataSource,
  ConnectorProvider,
  ImportSession,
  HttpFetcher,
  DataImporter,
  SyncNotifier,
  SyncLogger,
  FetchParams,
  SyncMeta,
  ImportResult,
  PullSessionResult,
  PullProgress,
} from './types'
import { DataSourceConfigError, type DataSourceManager } from './data-source-manager'

const MAX_PAGES_PER_PULL = 5000
const PULL_OVERLAP_SECONDS = 60
const SOURCE_UNAVAILABLE_LOG_COOLDOWN_MS = 5 * 60 * 1000
const SOURCE_UNAVAILABLE_ERROR_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT', 'ABORT_ERR'])

// ==================== Helpers ====================

export function buildPullUrl(baseUrl: string, remoteSessionId: string, params: FetchParams): string {
  const base = `${baseUrl}/sessions/${remoteSessionId}/messages`
  const qs: string[] = ['format=chatlab']
  if (params.since !== undefined && params.since > 0) qs.push(`since=${params.since}`)
  if (params.offset !== undefined && params.offset > 0) qs.push(`offset=${params.offset}`)
  if (params.limit !== undefined && params.limit > 0) qs.push(`limit=${params.limit}`)
  return base + '?' + qs.join('&')
}

export function deriveLocalSessionId(baseUrl: string, remoteSessionId: string): string {
  const hash = crypto.createHash('sha256').update(`${baseUrl}\0${remoteSessionId}`).digest('hex').slice(0, 12)
  return `remote_${hash}`
}

export function deriveConnectorLocalSessionId(connectorId: string, accountKey: string, remoteSessionId: string) {
  const hash = crypto.createHash('sha256').update([connectorId, accountKey, remoteSessionId].join('\0')).digest('hex')
  return 'conn_' + hash.slice(0, 12)
}

export function parseSyncFromFile(filePath: string): SyncMeta | null {
  try {
    const isJsonl = filePath.endsWith('.jsonl')
    if (isJsonl) {
      const content = fs.readFileSync(filePath, 'utf-8')
      const lines = content.trimEnd().split('\n')
      for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i--) {
        try {
          const obj = JSON.parse(lines[i])
          if (obj._type === 'sync') {
            return {
              hasMore: !!obj.hasMore,
              nextSince: obj.nextSince,
              nextOffset: obj.nextOffset,
              watermark: obj.watermark,
            }
          }
        } catch {
          continue
        }
      }
      return null
    }

    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw)
    if (parsed.sync && typeof parsed.sync === 'object') {
      const s = parsed.sync
      return { hasMore: !!s.hasMore, nextSince: s.nextSince, nextOffset: s.nextOffset, watermark: s.watermark }
    }
    return null
  } catch {
    return null
  }
}

function fileContainsMessages(filePath: string): boolean {
  try {
    if (filePath.endsWith('.jsonl')) {
      const content = fs.readFileSync(filePath, 'utf-8')
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const obj = JSON.parse(trimmed)
          if (obj._type === 'message') return true
        } catch {
          continue
        }
      }
      return false
    }

    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed.messages) && parsed.messages.length > 0
  } catch {
    return false
  }
}

function getMaxMessageTimestampFromFile(filePath: string): number | null {
  try {
    let maxTs: number | null = null
    const visitTimestamp = (value: unknown) => {
      const ts = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
      if (typeof ts === 'number' && Number.isFinite(ts)) {
        maxTs = maxTs === null ? ts : Math.max(maxTs, ts)
      }
    }

    if (filePath.endsWith('.jsonl')) {
      const content = fs.readFileSync(filePath, 'utf-8')
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const obj = JSON.parse(trimmed)
          if (obj._type === 'message') visitTimestamp(obj.timestamp)
        } catch {
          continue
        }
      }
      return maxTs
    }

    const raw = fs.readFileSync(filePath, 'utf-8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed.messages)) {
      for (const message of parsed.messages) {
        visitTimestamp(message?.timestamp)
      }
    }
    return maxTs
  } catch {
    return null
  }
}

function cleanupTempFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  } catch {
    /* ignore */
  }
}

function getErrorProp(error: unknown, prop: string): unknown {
  return error && typeof error === 'object' ? (error as Record<string, unknown>)[prop] : undefined
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error || 'Pull failed')
}

// 只把连接级网络错误归为数据源不可达；导入/解析/HTTP 状态码仍按单会话失败处理。
function describeSourceUnavailableError(error: unknown): string | null {
  let current: unknown = error
  while (current && typeof current === 'object') {
    const code = getErrorProp(current, 'code')
    const name = getErrorProp(current, 'name')
    if (typeof code === 'string' && SOURCE_UNAVAILABLE_ERROR_CODES.has(code)) {
      const address = getErrorProp(current, 'address')
      const port = getErrorProp(current, 'port')
      if (typeof address === 'string' && (typeof port === 'number' || typeof port === 'string')) {
        return `${code} ${address}:${port}`
      }
      const host = getErrorProp(current, 'hostname') ?? getErrorProp(current, 'host')
      return typeof host === 'string' ? `${code} ${host}` : code
    }
    if (name === 'AbortError') return 'Request timeout'
    current = getErrorProp(current, 'cause')
  }
  return null
}

// ==================== Pull Engine ====================

export interface PullEngineOptions {
  fetcher: HttpFetcher
  connector?: ConnectorProvider
  importer: DataImporter
  notifier: SyncNotifier
  dsManager: DataSourceManager
  logger?: SyncLogger
  /** Return true when an import is already in progress for the local session (skip pull) */
  isImporting?: (sessionId: string | undefined) => boolean
  /**
   * Called after a pull session completes successfully with the local session ID.
   * Used for post-import side effects (e.g. applying the platform owner profile).
   * Errors thrown by the hook never fail the pull.
   */
  onSessionImported?: (localSessionId: string) => void
}

interface PullRun {
  sourceId: string
  sessionId: string
  localId: string
  derivedId: string
  connector: boolean
  writing: boolean
  controller: AbortController
}

async function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, ms)
  const wake = () => resolve()
  signal.addEventListener('abort', wake, { once: true })
  try {
    await promise
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', wake)
  }
}

export class PullEngine {
  private readonly connector?: ConnectorProvider
  private readonly runs = new Map<PullRun, Promise<PullSessionResult>>()
  private readonly removing = new Map<string, string | undefined>()
  private stopping?: Promise<void>
  private fetcher: HttpFetcher
  private importer: DataImporter
  private notifier: SyncNotifier
  private dsManager: DataSourceManager
  private logger: SyncLogger
  private isImporting: (sessionId: string | undefined) => boolean
  private onSessionImported?: (localSessionId: string) => void
  private batches = new Map<string, { connector: boolean; pending: Map<string, ImportSession> }>()
  private progressMap = new Map<string, PullProgress>()
  private sourceUnavailableLogs = new Map<string, { detail: string; lastLoggedAt: number }>()

  constructor(options: PullEngineOptions) {
    this.connector = options.connector
    this.fetcher = options.fetcher
    this.importer = options.importer
    this.notifier = options.notifier
    this.dsManager = options.dsManager
    this.logger = options.logger ?? NOOP_LOGGER
    this.isImporting = options.isImporting ?? (() => false)
    this.onSessionImported = options.onSessionImported
  }

  getProgress(): PullProgress[] {
    return Array.from(this.progressMap.values())
  }

  isConnectorAvailable(id: string): boolean {
    return !this.stopping && !!this.connector?.isAvailable(id)
  }

  async cancelConnectorPulls(sourceId?: string, sessionId?: string) {
    let queued = 0
    for (const [id, batch] of this.batches) {
      if (!batch.connector || (sourceId && sourceId !== id)) continue
      if (sessionId) {
        if (batch.pending.delete(sessionId)) queued++
      } else {
        queued += batch.pending.size
        batch.pending.clear()
      }
    }
    const runs = [...this.runs.keys()].filter(
      (run) => run.connector && (!sourceId || run.sourceId === sourceId) && (!sessionId || run.sessionId === sessionId)
    )
    for (const run of runs) run.controller.abort()
    await Promise.allSettled(runs.map((run) => this.runs.get(run)))
    return queued + runs.length
  }

  isPullingSession(id: string): boolean {
    return [...this.runs.keys()].some((run) => run.localId === id || run.derivedId === id)
  }

  // Block new work until the caller finishes changing the subscription, including any rollback.
  async withPullsStopped<T>(sourceId: string, sessionId: string | undefined, remove: () => T | Promise<T>): Promise<T> {
    const active = [...this.runs.keys()].filter(
      (run) => run.sourceId === sourceId && (!sessionId || sessionId === run.sessionId)
    )
    if (this.removing.has(sourceId) || active.some((run) => run.writing)) {
      throw Object.assign(new Error('Import in progress'), { statusCode: 409 })
    }
    this.removing.set(sourceId, sessionId)
    try {
      const pending = this.batches.get(sourceId)?.pending
      if (sessionId) pending?.delete(sessionId)
      else pending?.clear()
      for (const run of active) run.controller.abort()
      await Promise.allSettled(active.map((run) => this.runs.get(run)))
      return await remove()
    } finally {
      this.removing.delete(sourceId)
    }
  }

  stop(): Promise<void> {
    return (this.stopping ??= this.drain())
  }

  private async drain() {
    for (const { pending } of this.batches.values()) pending.clear()
    for (const run of this.runs.keys()) {
      // Keep the current import alive through its binding and cursor update.
      if (!run.writing) run.controller.abort()
    }
    const pulls = Promise.allSettled(this.runs.values())
    try {
      await this.connector?.stopSetup?.()
    } finally {
      await pulls
    }
  }

  private async importTempFile(baseUrl: string, sess: ImportSession, tempFile: string): Promise<ImportResult> {
    let targetId = sess.targetSessionId
    if (!targetId) {
      const derived = deriveLocalSessionId(baseUrl, sess.remoteSessionId)
      if (this.importer.sessionExists(derived)) {
        targetId = derived
        this.logger.info(`[Pull] Reusing existing local session ${derived} for ${sess.id}`)
      }
    }

    const externalId = deriveLocalSessionId(baseUrl, sess.remoteSessionId)
    return this.importer.importFile(tempFile, targetId || undefined, externalId)
  }

  private deferRetryableImport(sess: ImportSession, error?: string): PullSessionResult {
    const errMsg = error || 'Import deferred'
    this.logger.info(`[Pull] Deferring ${sess.id}: ${errMsg}`)
    this.markProgressDone(sess.id)
    return { success: false, newMessageCount: 0, error: errMsg }
  }

  async executePullSession(sourceId: string, ds: DataSource, sess: ImportSession): Promise<PullSessionResult> {
    const currentDs = this.dsManager.get(sourceId)
    const current = currentDs?.sessions.find((s) => s.id === sess.id)
    if (!currentDs || !current) {
      this.logger.info(`[Pull] Skipping ${sess.id}: session no longer exists`)
      return { success: true, newMessageCount: 0 }
    }

    if (
      this.stopping ||
      (this.removing.has(sourceId) && (!this.removing.get(sourceId) || this.removing.get(sourceId) === sess.id))
    ) {
      return { success: false, newMessageCount: 0, error: 'CANCELLED' }
    }
    if (currentDs.connectorId !== ds.connectorId || current.remoteSessionId !== sess.remoteSessionId) {
      return { success: false, newMessageCount: 0, error: 'Source changed' }
    }
    const derivedId = isConnectorSource(currentDs)
      ? deriveConnectorLocalSessionId(currentDs.connectorId, currentDs.accountKey, current.remoteSessionId)
      : deriveLocalSessionId(currentDs.baseUrl, current.remoteSessionId)
    const localId = current.targetSessionId || derivedId
    if (
      this.isPullingSession(localId) ||
      this.isImporting(localId) ||
      (localId !== derivedId && this.isPullingSession(derivedId))
    ) {
      return { success: false, newMessageCount: 0, error: 'Import in progress' }
    }
    const run: PullRun = {
      sourceId,
      sessionId: current.id,
      localId,
      derivedId,
      controller: new AbortController(),
      writing: false,
      connector: isConnectorSource(currentDs),
    }
    const task = isConnectorSource(currentDs)
      ? this.pullConnector(currentDs, current, derivedId, run)
      : this.pullHttp(currentDs, current, run)
    this.runs.set(run, task)
    try {
      return await task
    } finally {
      this.runs.delete(run)
    }
  }

  private async pullHttp(ds: HttpDataSource, sess: ImportSession, run: PullRun): Promise<PullSessionResult> {
    const sourceId = ds.id
    const signal = run.controller.signal
    const checkCurrent = () => {
      const latest = this.dsManager.get(sourceId)
      const current = latest?.sessions.find((s) => s.id === sess.id)
      if (
        signal.aborted ||
        !latest ||
        isConnectorSource(latest) ||
        latest.baseUrl !== ds.baseUrl ||
        !current ||
        current.remoteSessionId !== sess.remoteSessionId ||
        current.targetSessionId !== sess.targetSessionId
      ) {
        run.controller.abort()
        throw new Error('CANCELLED')
      }
    }
    let totalNewMessages = 0
    let since = sess.lastPullAt
    let offset: number | undefined
    let nextPullSince = sess.lastPullAt
    let pageCount = 0
    let resyncAttempted = false

    this.progressMap.set(sess.id, { sessionId: sess.id, sessionName: sess.name, current: 0, pages: 0, done: false })

    try {
      while (pageCount < MAX_PAGES_PER_PULL) {
        pageCount++
        const fetchPage = () => {
          if (this.stopping) run.controller.abort()
          checkCurrent()
          return this.fetcher.fetchToTempFile(
            ds.baseUrl,
            sess.remoteSessionId,
            ds.token,
            { since, offset, limit: ds.pullLimit },
            signal
          )
        }
        let tempFile = await fetchPage()
        try {
          // Empty terminal pages can carry a watermark. Retried pages have the same cancellation and write rules.
          const retryDelays = [2000, 3000, 5000]
          let sync: SyncMeta | null
          let empty = false
          for (let retry = 0; ; retry++) {
            checkCurrent()
            const size = fs.statSync(tempFile).size
            sync = parseSyncFromFile(tempFile)
            if (size === 0) {
              empty = true
              break
            }
            if (size >= 1024 || sync?.hasMore !== false || fileContainsMessages(tempFile)) break
            if (sync.nextSince !== undefined) nextPullSince = Math.max(nextPullSince, sync.nextSince)
            if (retry === retryDelays.length) {
              empty = true
              break
            }
            cleanupTempFile(tempFile)
            this.logger.info(`[Pull] ${sess.id} page ${pageCount}: retrying empty response`)
            await waitForRetry(retryDelays[retry], signal)
            tempFile = await fetchPage()
          }
          if (empty) break
          const maxMessageTs = getMaxMessageTimestampFromFile(tempFile)
          run.writing = true
          const result = await this.importTempFile(ds.baseUrl, sess, tempFile)
          run.writing = false
          checkCurrent()

          if (result.needFullResync && !resyncAttempted) {
            resyncAttempted = true
            this.logger.info(`[Pull] Resetting since=0 for ${sess.id} full resync`)
            since = 0
            offset = undefined
            nextPullSince = 0
            pageCount = 0
            sess.targetSessionId = ''
            sess.lastPullAt = 0
            this.dsManager.updateSession(sourceId, sess.id, { targetSessionId: '', lastPullAt: 0 })
            continue
          }

          if (result.needFullResync) {
            const errMsg = 'Full resync failed'
            this.logger.error(`[Pull] Full resync already attempted for ${sess.id}, aborting`)
            this.dsManager.updateSession(sourceId, sess.id, {
              lastStatus: 'error',
              lastNewMessages: totalNewMessages,
              lastError: errMsg,
            })
            this.notifier.onPullResult(sourceId, sess.id, 'error', errMsg)
            this.markProgressDone(sess.id)
            return { success: false, newMessageCount: 0, error: errMsg }
          }

          if (!result.success) {
            if (result.retryable) return this.deferRetryableImport(sess, result.error)

            const errMsg = result.error || 'Import failed'
            this.dsManager.updateSession(sourceId, sess.id, {
              lastStatus: 'error',
              lastNewMessages: totalNewMessages,
              lastError: errMsg,
            })
            this.notifier.onPullResult(sourceId, sess.id, 'error', errMsg)
            this.markProgressDone(sess.id)
            return { success: false, newMessageCount: 0, error: errMsg }
          }

          if (!sess.targetSessionId && result.sessionId) {
            sess.targetSessionId = result.sessionId
            this.dsManager.updateSession(sourceId, sess.id, { targetSessionId: result.sessionId })
          }

          totalNewMessages += result.newMessageCount
          if (maxMessageTs !== null) nextPullSince = Math.max(nextPullSince, maxMessageTs)
          this.progressMap.set(sess.id, {
            sessionId: sess.id,
            sessionName: sess.name,
            current: totalNewMessages,
            pages: pageCount,
            done: false,
          })

          if (sync?.nextSince !== undefined) nextPullSince = Math.max(nextPullSince, sync.nextSince)

          if (!sync || !sync.hasMore) break

          // 游标推进优先使用时间戳链；旧数据源只返回 nextOffset 时，继续使用 offset 续拉同一个 since 窗口。
          if (sync.nextSince !== undefined) {
            since = sync.nextSince
            offset = undefined
          } else if (sync.nextOffset !== undefined) {
            offset = sync.nextOffset
          } else {
            this.logger.warn(`[Pull] ${sess.id} returned hasMore=true without nextSince or nextOffset, stopping`)
            break
          }
        } finally {
          run.writing = false
          cleanupTempFile(tempFile)
        }
      }

      if (pageCount >= MAX_PAGES_PER_PULL) {
        this.logger.warn(`[Pull] ${sess.id} reached page limit (${MAX_PAGES_PER_PULL}), data may be incomplete`)
      }

      // 保留 overlap 窗口，但成功拉取未观察到更新游标时不能把已保存游标向后移动。
      const savedLastPullAt = Math.max(sess.lastPullAt, Math.max(0, nextPullSince - PULL_OVERLAP_SECONDS))
      this.dsManager.updateSession(sourceId, sess.id, {
        lastPullAt: savedLastPullAt,
        lastStatus: 'success',
        lastNewMessages: totalNewMessages,
        lastError: '',
      })
      return this.completePull(sourceId, sess.id, sess.targetSessionId, totalNewMessages)
    } catch (error: any) {
      if (signal.aborted) {
        this.markProgressDone(sess.id)
        return { success: false, newMessageCount: totalNewMessages, error: 'CANCELLED' }
      }
      const sourceUnavailable = describeSourceUnavailableError(error)
      const errMsg = sourceUnavailable ?? getErrorMessage(error)
      if (!sourceUnavailable) {
        this.logger.error(`[Pull] Pull failed for ${sess.id}: ${errMsg}`)
      }
      this.markProgressDone(sess.id)
      try {
        // A failed config commit must not be retried as an error-status write advancing the cursor.
        // Failure updates are status-only: never write lastPullAt from this snapshot, or a
        // concurrent pull's newer cursor could be overwritten (and the window re-fetched).
        if (error instanceof DataSourceConfigError) throw error
        this.dsManager.updateSession(sourceId, sess.id, {
          lastStatus: 'error',
          lastNewMessages: totalNewMessages,
          lastError: errMsg,
        })
      } catch (configError) {
        this.notifier.onPullResult(sourceId, sess.id, 'error', getErrorMessage(configError))
        throw configError
      }
      this.notifier.onPullResult(sourceId, sess.id, 'error', errMsg)
      return { success: false, newMessageCount: 0, error: errMsg, sourceUnavailable: !!sourceUnavailable }
    }
  }

  // Files are imported serially; a failed attempt may leave rows, never a partially advanced cursor.
  private async pullConnector(
    ds: ConnectorDataSource,
    sess: ImportSession,
    localId: string,
    run: PullRun
  ): Promise<PullSessionResult> {
    const signal = run.controller.signal
    const progress = { sourceId: ds.id, sessionId: sess.id, sessionName: sess.name, current: 0, pages: 0, done: false }
    this.progressMap.set(sess.id, progress)
    try {
      if (!this.connector || !this.isConnectorAvailable(ds.connectorId)) throw new Error('NOT_INSTALLED')
      let target = this.importer.sessionExists(localId) ? localId : undefined
      let cursor = sess.cursor
      // A partial rebuild must never make the deleted database's old cursor valid again.
      const restartFull = () => {
        if (!this.dsManager.updateSession(ds.id, sess.id, { targetSessionId: '', cursor: undefined })) {
          throw new Error('CANCELLED')
        }
        target = undefined
        cursor = undefined
        progress.current = 0
        progress.pages = 0
      }
      if (!target && sess.targetSessionId && cursor !== undefined) restartFull()
      for (;;) {
        let resync = false
        let deferred = false
        try {
          const result = await this.connector.exportSession(
            ds,
            {
              mode: cursor === undefined ? 'full' : 'incremental',
              remoteSessionId: sess.remoteSessionId,
              cursor,
              limit: ds.pullLimit,
            },
            signal,
            async (file) => {
              if (signal.aborted || !this.dsManager.get(ds.id)?.sessions.some((s) => s.id === sess.id))
                throw new Error('CANCELLED')
              // A connector checkpoints its binding and cursor only after the export finishes.
              run.writing = true
              const imported = await this.importer.importFile(file, target, localId, {
                preserveFallbackMultiplicity: true,
              })
              if (!imported.success) {
                resync = !!imported.needFullResync && cursor !== undefined
                deferred = !!imported.retryable
                throw new Error('IMPORT_FAILED')
              }
              target = localId
              progress.current += imported.newMessageCount
              progress.pages++
              return imported.newMessageCount
            }
          )
          if (signal.aborted) throw new Error('CANCELLED')
          const saved = this.dsManager.updateSession(ds.id, sess.id, {
            targetSessionId: target ?? '',
            cursor: result.nextCursor ?? cursor,
            lastPullAt: Math.floor(Date.now() / 1000),
            lastStatus: 'success',
            lastError: '',
            lastNewMessages: progress.current,
          })
          if (!saved) throw new Error('CANCELLED')
          return this.completePull(ds.id, sess.id, progress.pages ? localId : '', progress.current)
        } catch (error) {
          if (signal.aborted) throw new Error('CANCELLED')
          if (deferred) return this.deferRetryableImport(sess, 'Import in progress')
          if (!resync) throw error
          restartFull()
        }
      }
    } catch (error) {
      this.markProgressDone(sess.id)
      if (error instanceof DataSourceConfigError) throw error
      const code = getErrorProp(error, 'code')
      const detail = typeof code === 'string' ? code : getErrorMessage(error)
      const message = /^[A-Z_]+$/.test(detail) ? detail : 'CONNECTOR_FAILED'
      if (message === 'CANCELLED') {
        // The registry may abort the whole source during uninstall, independently of the caller.
        if (!signal.aborted) this.batches.get(ds.id)?.pending.clear()
      } else {
        this.dsManager.updateSession(ds.id, sess.id, {
          lastStatus: 'error',
          lastNewMessages: progress.current,
          lastError: message,
        })
        this.logger.error('[Pull] Connector sync failed for ' + ds.id + ': ' + message)
        this.notifier.onPullResult(ds.id, sess.id, 'error', message)
      }
      return { success: false, newMessageCount: 0, error: message }
    }
  }

  private completePull(sourceId: string, sessionId: string, targetId: string, newMessageCount: number) {
    if (newMessageCount > 0) this.notifier.onSessionListChanged()
    this.notifier.onPullResult(sourceId, sessionId, 'success', '+' + newMessageCount + ' messages')
    this.markProgressDone(sessionId)
    if (targetId && this.onSessionImported) {
      try {
        this.onSessionImported(targetId)
      } catch (error) {
        this.logger.warn('[Pull] onSessionImported hook failed for ' + sessionId + ': ' + error)
      }
    }
    return { success: true, newMessageCount }
  }

  private markProgressDone(sessionId: string): void {
    const p = this.progressMap.get(sessionId)
    if (p) {
      p.done = true
      setTimeout(() => {
        if (this.progressMap.get(sessionId) === p) this.progressMap.delete(sessionId)
      }, 5000)?.unref?.()
    }
  }

  async pullAllSessions(ds: DataSource): Promise<void> {
    await this.pullBatch(ds)
  }

  // One batch per source. New subscriptions can join a running connector without another process.
  private async pullBatch(ds: DataSource): Promise<{ success: boolean; error?: string }> {
    if (this.stopping) return { success: false, error: 'CANCELLED' }
    if (this.batches.has(ds.id)) {
      this.logger.info(`[Pull] Skipping pull for ${ds.id}: pull already in progress`)
      return isConnectorSource(ds) ? { success: false, error: 'Import in progress' } : { success: true }
    }
    const pending = new Map(ds.sessions.map((session) => [session.id, session]))
    this.batches.set(ds.id, { connector: isConnectorSource(ds), pending })
    try {
      const errors: string[] = []
      let sourceUnavailable = false
      for (const sess of pending.values()) {
        pending.delete(sess.id)
        const result = await this.executePullSession(ds.id, ds, sess)
        if (!result.success && result.error) {
          errors.push(
            isConnectorSource(ds) && ds.sessions.length === 1 ? result.error : `${sess.name}: ${result.error}`
          )
        }
        if (result.sourceUnavailable && result.error) {
          sourceUnavailable = true
          this.markRemainingSessionsSourceUnavailable(ds.id, pending.values(), result.error)
          this.logSourceUnavailable(ds, result.error, pending.size + 1)
          break
        }
      }
      if (!sourceUnavailable) this.sourceUnavailableLogs.delete(ds.id)
      return errors.length ? { success: false, error: errors.join('; ') } : { success: true }
    } finally {
      this.batches.delete(ds.id)
    }
  }

  private markRemainingSessionsSourceUnavailable(
    sourceId: string,
    remaining: Iterable<ImportSession>,
    detail: string
  ): void {
    for (const sess of remaining) {
      // Status-only update: do not write lastPullAt from this (possibly stale)
      // snapshot, or it could overwrite a newer cursor written by a concurrent pull.
      this.dsManager.updateSession(sourceId, sess.id, {
        lastStatus: 'error',
        lastError: detail,
      })
      this.notifier.onPullResult(sourceId, sess.id, 'error', detail)
      this.markProgressDone(sess.id)
    }
  }

  private logSourceUnavailable(ds: DataSource, detail: string, affectedSessions: number): void {
    const now = Date.now()
    const previous = this.sourceUnavailableLogs.get(ds.id)
    if (previous && previous.detail === detail && now - previous.lastLoggedAt < SOURCE_UNAVAILABLE_LOG_COOLDOWN_MS) {
      return
    }
    this.sourceUnavailableLogs.set(ds.id, { detail, lastLoggedAt: now })
    this.logger.warn(`[Pull] Source ${ds.id} unavailable: ${detail}, skipped ${affectedSessions} sessions`)
  }

  // A connector shares one working directory across its subscriptions. Keep HTTP discovery pulls independent.
  async triggerAddedSessions(sourceId: string, added: Array<{ id: string }>): Promise<void> {
    const ds = this.dsManager.get(sourceId)
    if (this.stopping || !ds || !added.length) return
    if (isConnectorSource(ds)) {
      const ids = new Set(added.map((session) => session.id))
      const sessions = ds.sessions.filter((session) => ids.has(session.id))
      const running = this.batches.get(sourceId)
      if (running) {
        for (const session of sessions) running.pending.set(session.id, session)
        return
      }
      return this.pullAllSessions({ ...ds, sessions })
    }
    await Promise.all(added.map((session) => this.triggerPull(sourceId, session.id)))
  }

  async triggerPull(sourceId: string, sessionId?: string): Promise<{ success: boolean; error?: string }> {
    const ds = this.dsManager.get(sourceId)
    if (!ds) return { success: false, error: 'Data source not found' }

    if (sessionId) {
      const sess = ds.sessions.find((s) => s.id === sessionId)
      if (!sess) return { success: false, error: 'Session not found' }
      if (isConnectorSource(ds)) return this.pullBatch({ ...ds, sessions: [sess] })
      const result = await this.executePullSession(sourceId, ds, sess)
      if (result.sourceUnavailable && result.error) this.logSourceUnavailable(ds, result.error, 1)
      if (result.success) this.sourceUnavailableLogs.delete(ds.id)
      return { success: result.success, error: result.error }
    }

    return this.pullBatch(ds)
  }

  async triggerPullAll(sourceId: string): Promise<{ success: boolean; error?: string }> {
    return this.triggerPull(sourceId)
  }
}
