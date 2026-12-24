/**
 * @openchatlab/sync — Data source configuration manager
 *
 * Extracted from electron/main/api/dataSource.ts.
 * Parameterized by `configDir` so it works in both Electron and CLI.
 *
 * DataSource (remote server) → ImportSession[] (subscribed conversations)
 */

import fs from 'node:fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { HTTP_PULL_CONNECTOR_ID, isConnectorSource, NOOP_LOGGER } from './types'
import type { ConnectorDataSource, DataSource, DataSourceUpdatable, ImportSession, SyncLogger, SyncMode } from './types'

const CONFIG_FILE = 'data-sources.json'

export class DataSourceConfigError extends Error {
  override name = 'DataSourceConfigError'
}

function generateId(prefix: string = 'ds'): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`
}

export function normalizeBaseUrl(input: string): string {
  let url = input.trim().replace(/\/+$/, '')
  if (url && !/^https?:\/\//i.test(url)) {
    url = `http://${url}`
  }
  if (url && !url.endsWith('/api/v1')) {
    url = url.replace(/\/api\/v1$/, '') + '/api/v1'
  }
  return url
}

function isValidDataSourceArray(data: unknown): data is DataSource[] {
  if (!Array.isArray(data)) return false
  return data.every((item) => item && typeof item === 'object' && Array.isArray((item as any).sessions))
}

function createSubscription(sess: { name: string; remoteSessionId: string }): ImportSession {
  return {
    id: generateId('sess'),
    name: sess.name,
    remoteSessionId: sess.remoteSessionId,
    targetSessionId: '',
    lastPullAt: 0,
    lastStatus: 'idle',
    lastError: '',
    lastNewMessages: 0,
  }
}

export class DataSourceManager {
  // A one-time import uses the same pull engine, but never creates a scheduled or persisted subscription.
  private readonly transient = new Map<string, ConnectorDataSource>()
  private configDir: string
  private logger: SyncLogger

  constructor(configDir: string, logger?: SyncLogger) {
    this.configDir = configDir
    this.logger = logger ?? NOOP_LOGGER
  }

  private getConfigPath(): string {
    return path.join(this.configDir, CONFIG_FILE)
  }

  private ensureDir(): void {
    fs.mkdirSync(this.configDir, { recursive: true })
  }

  // ==================== Load / Save ====================

  loadAll(): DataSource[] {
    const filePath = this.getConfigPath()
    try {
      const raw = fs.readFileSync(filePath, 'utf-8')
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        // Native JSON errors can include configuration fragments containing access tokens.
        throw new Error('Invalid JSON. Restore or repair the file before making changes.')
      }
      if (!isValidDataSourceArray(parsed)) {
        throw new Error('Invalid data source config format. Restore or repair the file before making changes.')
      }
      for (const ds of parsed) {
        ds.connectorId ??= HTTP_PULL_CONNECTOR_ID
        ds.syncMode ??= isConnectorSource(ds) ? 'manual' : 'scheduled'
        if (isConnectorSource(ds) && (!ds.accountKey?.trim() || !ds.connectorId.trim())) {
          throw new Error('Missing connector or account identity.')
        }
        if (!ds.pullLimit) ds.pullLimit = 1000
      }
      return parsed
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      const error = new DataSourceConfigError(`Failed to load data source config: ${filePath}`, { cause: err })
      this.logger.error('[DataSource] Failed to load config', error)
      throw error
    }
  }

  private saveAll(sources: DataSource[]): void {
    const filePath = this.getConfigPath()
    const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomUUID()}`
    try {
      this.ensureDir()
      fs.writeFileSync(tempPath, JSON.stringify(sources, null, 2), { encoding: 'utf-8', mode: 0o600 })
      fs.renameSync(tempPath, filePath)
    } catch (err) {
      const error = new DataSourceConfigError(`Failed to save data source config: ${filePath}`, { cause: err })
      this.logger.error('[DataSource] Failed to save config', error)
      throw error
    } finally {
      try {
        fs.rmSync(tempPath, { force: true })
      } catch (err) {
        this.logger.error('[DataSource] Failed to remove temporary config', err)
      }
    }
  }

  // ==================== DataSource CRUD ====================

  get(id: string): DataSource | null {
    return this.transient.get(id) || this.loadAll().find((s) => s.id === id) || null
  }

  add(partial: {
    name?: string
    baseUrl: string
    token: string
    intervalMinutes: number
    pullLimit?: number
  }): DataSource {
    const sources = this.loadAll()
    const ds: DataSource = {
      id: generateId('src'),
      connectorId: HTTP_PULL_CONNECTOR_ID,
      syncMode: 'scheduled',
      name: partial.name || '',
      baseUrl: normalizeBaseUrl(partial.baseUrl),
      token: partial.token,
      intervalMinutes: partial.intervalMinutes,
      pullLimit: partial.pullLimit || 1000,
      enabled: true,
      createdAt: Math.floor(Date.now() / 1000),
      sessions: [],
    }
    sources.push(ds)
    this.saveAll(sources)
    return ds
  }

  // Account identity is immutable: changing it would reuse a different account's cursors and database.
  addConnector(
    input: {
      connectorId: string
      accountKey: string
      name?: string
      syncMode?: SyncMode
      intervalMinutes: number
      pullLimit?: number
    },
    setup?: { id: string; sessions: { name: string; remoteSessionId: string }[]; once: boolean }
  ): ConnectorDataSource {
    if (
      !input.accountKey?.trim() ||
      input.accountKey.includes('\0') ||
      !input.connectorId?.trim() ||
      input.connectorId.startsWith('builtin.')
    ) {
      throw new Error('Expected an installed connector and a stable account key.')
    }
    const sources = this.loadAll()
    const ds: ConnectorDataSource = {
      id: setup?.id ?? generateId('src'),
      connectorId: input.connectorId,
      accountKey: input.accountKey,
      name: input.name || '',
      syncMode: input.syncMode ?? 'manual',
      intervalMinutes: input.intervalMinutes,
      pullLimit: input.pullLimit || 1000,
      enabled: true,
      createdAt: Math.floor(Date.now() / 1000),
      sessions: setup?.sessions.map(createSubscription) ?? [],
    }
    if (setup?.once) {
      this.transient.set(ds.id, ds)
      return ds
    }
    sources.push(ds)
    this.saveAll(sources)
    return ds
  }

  update(id: string, updates: DataSourceUpdatable): DataSource | null {
    const sources = this.loadAll()
    const idx = sources.findIndex((s) => s.id === id)
    if (idx === -1) return null
    const ds = sources[idx]
    if (updates.name !== undefined) ds.name = updates.name
    if (isConnectorSource(ds)) {
      if (updates.syncMode === 'manual' || updates.syncMode === 'scheduled') ds.syncMode = updates.syncMode
    } else {
      if (updates.baseUrl !== undefined) ds.baseUrl = normalizeBaseUrl(updates.baseUrl)
      if (updates.token !== undefined) ds.token = updates.token
    }
    if (updates.intervalMinutes !== undefined) ds.intervalMinutes = updates.intervalMinutes
    if (updates.pullLimit !== undefined) ds.pullLimit = updates.pullLimit
    if (updates.enabled !== undefined) ds.enabled = updates.enabled
    this.saveAll(sources)
    return ds
  }

  delete(id: string): boolean {
    if (this.transient.delete(id)) return true
    const sources = this.loadAll()
    const filtered = sources.filter((s) => s.id !== id)
    if (filtered.length === sources.length) return false
    this.saveAll(filtered)
    return true
  }

  // ==================== ImportSession CRUD ====================

  addSessions(sourceId: string, sessions: Array<{ name: string; remoteSessionId: string }>): ImportSession[] {
    const sources = this.loadAll()
    const ds = sources.find((s) => s.id === sourceId)
    if (!ds) return []

    const added: ImportSession[] = []
    for (const sess of sessions) {
      if (ds.sessions.some((s) => s.remoteSessionId === sess.remoteSessionId)) continue
      const imp = createSubscription(sess)
      ds.sessions.push(imp)
      added.push(imp)
    }
    this.saveAll(sources)
    return added
  }

  // Bind removal to the subscription the user selected, even across asynchronous handle release.
  prepareSessionRemoval(sourceId: string, sessionId: string) {
    const source = this.get(sourceId)
    const session = source?.sessions.find((item) => item.id === sessionId)
    if (!source || !session) return null
    const matches = (candidate: DataSource) =>
      candidate.id === source.id &&
      candidate.createdAt === source.createdAt &&
      candidate.connectorId === source.connectorId &&
      (isConnectorSource(source)
        ? isConnectorSource(candidate) && candidate.accountKey === source.accountKey
        : !isConnectorSource(candidate) && candidate.baseUrl === source.baseUrl)

    return {
      targetSessionId: session.targetSessionId,
      commit: () => {
        const sources = this.loadAll()
        const current = sources.find(matches)
        const index = current?.sessions.findIndex((item) => item.id === sessionId) ?? -1
        const removed = current?.sessions[index]
        if (
          !current ||
          !removed ||
          removed.remoteSessionId !== session.remoteSessionId ||
          removed.targetSessionId !== session.targetSessionId
        ) {
          throw Object.assign(new Error('Subscription changed during removal'), { statusCode: 409 })
        }
        current.sessions.splice(index, 1)
        this.saveAll(sources)
        return () => {
          const latest = this.loadAll()
          const destination = latest.find(matches)
          if (
            !destination ||
            destination.sessions.some(
              (item) => item.id === sessionId || item.remoteSessionId === removed.remoteSessionId
            )
          )
            return false
          destination.sessions.splice(index, 0, removed)
          this.saveAll(latest)
          return true
        }
      },
    }
  }

  updateSession(sourceId: string, sessionId: string, updates: Partial<ImportSession>): ImportSession | null {
    const temp = this.transient.get(sourceId)
    const sources = temp ? [temp] : this.loadAll()
    const ds = sources.find((s) => s.id === sourceId)
    if (!ds) return null
    const sess = ds.sessions.find((s) => s.id === sessionId)
    if (!sess) return null
    Object.assign(sess, updates, { id: sessionId })
    if (!temp) this.saveAll(sources)
    return sess
  }
}
