/**
 * 数据库连接管理器
 *
 * 管理 ChatLab 会话数据库的打开、缓存与关闭。
 * 等效于 electron/main/worker/core/dbCore.ts 中的 dbCache 机制，
 * 但基于 DatabaseAdapter 接口而非直接使用 better-sqlite3。
 */

import * as fs from 'fs'
import * as path from 'path'
import type { DatabaseAdapter, PathProvider } from '@openchatlab/core'
import {
  CHAT_DB_TABLES,
  isChatSessionDb,
  runMigrations as coreRunMigrations,
  needsMigration as coreNeedsMigration,
  CURRENT_SCHEMA_VERSION,
  getSchemaVersion,
} from '@openchatlab/core'
import { isDataDirImportActive } from './import/import-lock'
import { openBetterSqliteDatabase } from './better-sqlite3-adapter'
import { deleteSessionCache } from './cache/session-cache'
import {
  assertDataDirCompatible,
  DataDirCompatibilityError,
  isRuntimeVersionAtLeast,
  readDataDirCompatibilityMeta,
  type RuntimeIdentity,
} from './data-dir-compat'
import { CHAT_DB_COMPATIBILITY_RAISES, getChatDbMigrations, raiseChatDbCompatibilityGate } from './migrations'
import { getContactsFactsCacheDir } from './services/contacts/paths'
import {
  getGlobalInsightDir,
  getGlobalInsightFactsCacheDir,
  getTimeInvestmentDir,
  getTimeInvestmentFactsCacheDir,
} from './services/global-insight/paths'
import { deleteAnnualSummarySnapshots } from './services/global-insight/snapshot'
import { deleteTimeInvestmentSnapshots } from './services/global-insight/time-investment-snapshot'
import { getPeopleRelationshipsFactsCacheDir } from './services/people/relationships/paths'
import { assertSessionChatTopicsIdle, deleteSessionChatTopics } from './services/topics/store'

interface DatabaseManagerOptions {
  nativeBinding?: string
  runtime?: RuntimeIdentity
  allowMissingRuntimeForTests?: boolean
}

interface OpenRawSessionDatabaseOptions {
  readonly?: boolean
  create?: boolean
  initializeChatTables?: boolean
  migrateExisting?: boolean
}

/**
 * List database candidates that require further inspection.
 * macOS AppleDouble `._*` files contain metadata rather than SQLite data.
 */
export function listDatabaseCandidateIds(databaseDir: string): string[] {
  if (!fs.existsSync(databaseDir)) return []

  return fs
    .readdirSync(databaseDir)
    .filter((fileName) => fileName.endsWith('.db') && !fileName.startsWith('._'))
    .map((fileName) => fileName.slice(0, -3))
}

/** A non-ChatLab SQLite file may be skipped during discovery, not opened directly. */
class NotChatLabSessionError extends Error {
  constructor(sessionId: string) {
    super(`Not a ChatLab session database: ${sessionId}`)
    this.name = 'NotChatLabSessionError'
  }
}

export class DatabaseManager {
  private readonly analyses = new Set<() => string | undefined>()

  trackAnalysis(work: Promise<unknown>, currentSession: () => string | undefined): void {
    this.analyses.add(currentSession)
    const release = () => this.analyses.delete(currentSession)
    void work.then(release, release)
  }

  private readonly deleting = new Set<string>()

  isSessionDeleting(sessionId: string): boolean {
    return this.deleting.has(sessionId)
  }

  private assertSessionAvailable(sessionId: string): void {
    if (this.deleting.has(sessionId))
      throw Object.assign(new Error('Session deletion in progress'), { statusCode: 409 })
  }

  beginSessionDeletion(sessionId: string): () => void {
    this.assertSessionAvailable(sessionId)
    this.deleting.add(sessionId)
    return () => this.deleting.delete(sessionId)
  }

  assertSessionIdle(sessionId: string, checkTopics: boolean): void {
    if (isDataDirImportActive(this.pathProvider.getUserDataDir())) {
      throw Object.assign(new Error('Import in progress'), { statusCode: 409 })
    }
    if ([...this.analyses].some((current) => current() === sessionId)) {
      throw Object.assign(new Error('Analysis in progress'), { statusCode: 409 })
    }
    if (checkTopics) this.assertTopicsIdle(sessionId)
  }

  private assertTopicsIdle(sessionId: string): void {
    assertSessionChatTopicsIdle(this.pathProvider.getUserDataDir(), sessionId, { nativeBinding: this.nativeBinding })
  }

  private cache = new Map<string, DatabaseAdapter>()
  private nativeBinding?: string
  private runtime: RuntimeIdentity | null

  constructor(
    private pathProvider: PathProvider,
    options: DatabaseManagerOptions = {}
  ) {
    if (!options.runtime && !options.allowMissingRuntimeForTests) {
      throw new Error('DatabaseManager runtime identity is required for data directory compatibility checks.')
    }

    this.nativeBinding = options?.nativeBinding
    this.runtime = options?.runtime ?? null
  }

  /**
   * Open a session DB (read-only by default, cached).
   */
  open(sessionId: string, options?: { readonly?: boolean }): DatabaseAdapter | null {
    this.assertSessionAvailable(sessionId)
    this.assertCompatible()

    if (this.cache.has(sessionId)) {
      return this.cache.get(sessionId)!
    }

    const dbPath = this.getDbPath(sessionId)
    if (!fs.existsSync(dbPath)) return null

    this.migrateIfNeeded(dbPath)
    this.assertCompatible()

    const adapter = openBetterSqliteDatabase(dbPath, {
      readonly: options?.readonly ?? true,
      nativeBinding: this.nativeBinding,
    })
    this.cache.set(sessionId, adapter)
    return adapter
  }

  private migrateIfNeeded(dbPath: string): void {
    const readonlyAdapter = openBetterSqliteDatabase(dbPath, {
      readonly: true,
      nativeBinding: this.nativeBinding,
    })

    try {
      if (!isChatSessionDb(readonlyAdapter)) return
      this.raiseCompatibilityGateIfNeeded(getSchemaVersion(readonlyAdapter))
      if (!coreNeedsMigration(readonlyAdapter, CURRENT_SCHEMA_VERSION)) return
    } finally {
      readonlyAdapter.close()
    }

    const adapter = openBetterSqliteDatabase(dbPath, {
      readonly: false,
      nativeBinding: this.nativeBinding,
    })

    try {
      const migrations = getChatDbMigrations()
      this.runMigrations(adapter, migrations)
    } finally {
      adapter.close()
    }
  }

  /**
   * Open an uncached session database strictly for reading, without migrations.
   * This shared API is also used by CLI import analysis: do not require the
   * current schema here. The caller owns and must close the connection.
   */
  openReadonly(sessionId: string): DatabaseAdapter | null {
    this.assertCompatible()
    if (!fs.existsSync(this.getDbPath(sessionId))) return null
    return this.openRawSessionDatabase(sessionId, { readonly: true })
  }

  /**
   * Validate MCP session paths without tightening the shared CLI/desktop APIs.
   * Reject out-of-scope files, directory traversal, symlinks and non-files.
   */
  private resolveMcpSessionPath(sessionId: string): string | null {
    if (
      !sessionId ||
      sessionId === '.' ||
      sessionId === '..' ||
      /[\\/:]/.test(sessionId) ||
      [...sessionId].some((character) => character.charCodeAt(0) < 32) ||
      /[. ]$/.test(sessionId) ||
      path.isAbsolute(sessionId) ||
      path.win32.isAbsolute(sessionId)
    ) {
      throw new Error(`Invalid MCP session ID: ${JSON.stringify(sessionId)}`)
    }

    const databaseDir = this.pathProvider.getDatabaseDir()
    const dbPath = path.join(databaseDir, `${sessionId}.db`)
    let entry: fs.Stats
    try {
      entry = fs.lstatSync(dbPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    if (!entry.isFile() || entry.isSymbolicLink()) {
      throw new Error(`Invalid MCP session database path: ${sessionId}`)
    }

    // A configured database root may itself be a symlink. Resolve both sides
    // and verify the real target is the expected direct child of that root.
    const root = fs.realpathSync(databaseDir)
    const actual = fs.realpathSync(dbPath)
    if (path.relative(root, actual) !== `${sessionId}.db`) {
      throw new Error(`MCP session database is outside the configured directory: ${sessionId}`)
    }
    return dbPath
  }

  /**
   * MCP-only live SQLite read. No migrations or marker updates, and no
   * full-file snapshot: the native read transaction isolates committed data.
   * Normal WAL coordination may create/update -wal or -shm sidecars.
   */
  openMcpReadonly(sessionId: string): DatabaseAdapter | null {
    this.assertSessionAvailable(sessionId)
    this.assertCompatible()
    const dbPath = this.resolveMcpSessionPath(sessionId)
    if (!dbPath) return null
    const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding: this.nativeBinding })

    try {
      // BEGIN is deferred; the first schema query fixes the SQLite read view.
      // Closing this one-request connection releases the read transaction.
      db.exec('BEGIN')
      if (!isChatSessionDb(db)) {
        throw new NotChatLabSessionError(sessionId)
      }
      const schemaVersion = getSchemaVersion(db)
      // SQLite INTEGER-affinity columns may actually contain TEXT, REAL or
      // BLOB values. A type assertion cannot protect numeric comparisons
      // from coercing invalid values (e.g. nonnumeric text to NaN).
      if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 0) {
        throw new Error(
          `ChatLab session ${sessionId} has an invalid schema version. ` +
            'Cannot safely serve this database through read-only MCP tools.'
        )
      }
      // The runtime cannot understand a future schema or safely repair its
      // compatibility metadata; report the version mismatch before the gate.
      if (schemaVersion > CURRENT_SCHEMA_VERSION) {
        throw new Error(
          `ChatLab session ${sessionId} uses schema v${schemaVersion}, but read-only MCP tools require ` +
            `schema v${CURRENT_SCHEMA_VERSION}. Upgrade the ChatLab runtime to one that supports this newer schema.`
        )
      }

      this.assertReadonlyCompatibilityGate(schemaVersion)
      if (schemaVersion < CURRENT_SCHEMA_VERSION) {
        throw new Error(
          `ChatLab session ${sessionId} uses schema v${schemaVersion}, but read-only MCP tools require ` +
            `schema v${CURRENT_SCHEMA_VERSION}. Open the session with the current writable ChatLab runtime to migrate it first.`
        )
      }
      return db
    } catch (error) {
      db.close()
      throw error
    }
  }

  /**
   * Open a session DB in read-write mode and auto-run pending migrations.
   * Falls back to `open(id, { readonly: false })` if migration is unnecessary.
   */
  openWritable(sessionId: string): DatabaseAdapter | null {
    this.assertSessionAvailable(sessionId)
    this.assertCompatible()

    const existing = this.cache.get(sessionId)
    if (existing && !existing.readonly) return existing

    if (existing) {
      existing.close()
      this.cache.delete(sessionId)
    }

    const dbPath = this.getDbPath(sessionId)
    if (!fs.existsSync(dbPath)) return null

    const adapter = openBetterSqliteDatabase(dbPath, {
      readonly: false,
      nativeBinding: this.nativeBinding,
    })

    if (coreNeedsMigration(adapter, CURRENT_SCHEMA_VERSION)) {
      const migrations = getChatDbMigrations()
      this.runMigrations(adapter, migrations)
      this.assertCompatible()
    } else {
      this.raiseCompatibilityGateIfNeeded(getSchemaVersion(adapter))
    }

    this.cache.set(sessionId, adapter)
    return adapter
  }

  /**
   * 关闭指定会话的数据库连接
   */
  close(sessionId: string): void {
    const adapter = this.cache.get(sessionId)
    if (adapter) {
      adapter.close()
      this.cache.delete(sessionId)
    }
  }

  /**
   * 关闭所有数据库连接
   */
  closeAll(): void {
    for (const [id, adapter] of this.cache) {
      adapter.close()
      this.cache.delete(id)
    }
  }

  /**
   * 列举数据库目录下的所有聊天会话 ID
   */
  listSessionIds(): string[] {
    return this.listSessionCandidateIds().filter((id) => {
      const db = this.open(id)
      if (!db) return false
      return isChatSessionDb(db)
    })
  }

  /**
   * 仅列出数据库文件候选，不同步打开所有数据库。
   * 需要逐库检查、取消和时间预算的调用方应使用此入口后自行验证。
   */
  listSessionCandidateIds(): string[] {
    this.assertCompatible()
    return listDatabaseCandidateIds(this.pathProvider.getDatabaseDir())
  }

  /**
   * 只读列举聊天会话 ID，不触发数据库迁移或兼容门禁提升。
   * CLI 导入预分析需要枚举未升级的旧库，因此不可强制当前 Schema。
   */
  listSessionIdsReadonly(): string[] {
    this.assertCompatible()

    const dbDir = this.pathProvider.getDatabaseDir()
    return listDatabaseCandidateIds(dbDir).filter((sessionId) => {
      const db = this.openReadonly(sessionId)
      if (!db) return false
      try {
        return isChatSessionDb(db)
      } finally {
        db.close()
      }
    })
  }

  /** MCP session discovery performs the same strict schema preflight as MCP queries. */
  listSessionIdsMcpReadonly(): string[] {
    this.assertCompatible()

    return listDatabaseCandidateIds(this.pathProvider.getDatabaseDir()).filter((sessionId) => {
      let db: DatabaseAdapter | null
      try {
        db = this.openMcpReadonly(sessionId)
      } catch (error) {
        // Discovery may ignore proven non-ChatLab databases, but must not
        // silently swallow damaged databases or schema/gate/permission errors.
        if (error instanceof NotChatLabSessionError) return false
        throw error
      }
      if (!db) return false
      try {
        return true // openMcpReadonly has already validated its type and schema.
      } finally {
        db.close()
      }
    })
  }

  getUserDataDir(): string {
    return this.pathProvider.getUserDataDir()
  }

  getCacheDir(): string {
    return this.pathProvider.getCacheDir()
  }

  /**
   * 获取数据库文件路径
   */
  getDbPath(sessionId: string): string {
    return path.join(this.pathProvider.getDatabaseDir(), `${sessionId}.db`)
  }

  openRawSessionDatabase(sessionId: string, options: OpenRawSessionDatabaseOptions = {}): DatabaseAdapter {
    this.assertSessionAvailable(sessionId)
    this.assertCompatible()

    const dbPath = this.getDbPath(sessionId)
    if (!options.create && !fs.existsSync(dbPath)) {
      throw new Error(`Session database not found: ${sessionId}`)
    }

    if (!options.readonly) {
      this.close(sessionId)
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    }

    const adapter = openBetterSqliteDatabase(dbPath, {
      readonly: options.readonly ?? false,
      nativeBinding: this.nativeBinding,
    })

    try {
      if (options.initializeChatTables) adapter.exec(CHAT_DB_TABLES)
      if (
        options.migrateExisting &&
        !options.readonly &&
        isChatSessionDb(adapter) &&
        coreNeedsMigration(adapter, CURRENT_SCHEMA_VERSION)
      ) {
        this.runMigrations(adapter, getChatDbMigrations())
        this.assertCompatible()
      }
      return adapter
    } catch (error) {
      adapter.close()
      throw error
    }
  }

  /**
   * 删除一个会话在本地留下的完整文件集合。
   * SQLite WAL 模式会产生 sidecar 文件，前端查询还会写 JSON 缓存；只删主库会让列表和后续同步读到脏状态。
   */
  deleteSessionDatabaseFiles(sessionId: string, onCleanupError?: (error: unknown) => void): boolean {
    this.assertTopicsIdle(sessionId)
    this.close(sessionId)

    const dbPath = this.getDbPath(sessionId)
    const existed = ['', '-wal', '-shm'].some((suffix) => fs.existsSync(dbPath + suffix))
    try {
      fs.unlinkSync(dbPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }

    for (const suffix of ['-wal', '-shm']) {
      try {
        const filePath = dbPath + suffix
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
      } catch (error) {
        onCleanupError?.(error)
      }
    }

    // Derived data is removed only after the primary database is gone. If deleting the main file fails, callers get
    // the original filesystem error and can retry without losing paid topic snapshots or other cached results.
    deleteSessionChatTopics(this.pathProvider.getUserDataDir(), sessionId, { nativeBinding: this.nativeBinding })
    const cacheDir = this.pathProvider.getCacheDir()
    const userDataDir = this.pathProvider.getUserDataDir()
    for (const dir of [
      cacheDir,
      path.join(cacheDir, 'query'),
      getContactsFactsCacheDir(userDataDir),
      getGlobalInsightFactsCacheDir(userDataDir),
      getTimeInvestmentFactsCacheDir(userDataDir),
      getPeopleRelationshipsFactsCacheDir(userDataDir),
    ]) {
      deleteSessionCache(sessionId, dir, onCleanupError)
    }
    deleteAnnualSummarySnapshots(getGlobalInsightDir(userDataDir), onCleanupError)
    deleteTimeInvestmentSnapshots(getTimeInvestmentDir(userDataDir), onCleanupError)
    return existed
  }

  raiseCurrentChatDbCompatibilityGate(schemaVersion?: number): void {
    if (!this.runtime) return
    raiseChatDbCompatibilityGate(this.pathProvider, this.runtime, schemaVersion)
  }

  /**
   * A read-only MCP request cannot repair missing compatibility metadata. Reject
   * affected schemas until a writable runtime has safely restored the gate.
   */
  private assertReadonlyCompatibilityGate(schemaVersion: number): void {
    if (!this.runtime || !shouldRepairCompatibilityGate(schemaVersion)) return

    const userDataDir = this.pathProvider.getUserDataDir()
    const meta = readDataDirCompatibilityMeta(userDataDir)
    const missingGate = CHAT_DB_COMPATIBILITY_RAISES.find(
      ({ migrationVersion, minRuntimeVersion, dataCompatibilityVersion, reason }) =>
        schemaVersion >= migrationVersion &&
        (!meta ||
          !isRuntimeVersionAtLeast(meta.minRuntimeVersion, minRuntimeVersion) ||
          meta.dataCompatibilityVersion < dataCompatibilityVersion ||
          !meta.reasons.includes(reason))
    )
    if (!missingGate) return

    throw new DataDirCompatibilityError(
      'DATA_DIR_COMPATIBILITY_REPAIR_REQUIRED',
      `ChatLab session schema v${schemaVersion} requires an updated data-directory compatibility marker. ` +
        'Open the data directory with the current writable ChatLab runtime to repair it before using read-only MCP tools.',
      {
        userDataDir,
        metaPath: path.join(userDataDir, '.chatlab-meta.json'),
        currentVersion: this.runtime.version,
        minRuntimeVersion: missingGate.minRuntimeVersion,
      }
    )
  }

  assertCompatible(): void {
    if (!this.runtime) return
    assertDataDirCompatible(this.pathProvider, this.runtime)
  }

  private runMigrations(adapter: DatabaseAdapter, migrations: ReturnType<typeof getChatDbMigrations>): void {
    const beforeVersion = getSchemaVersion(adapter)
    const migrated = coreRunMigrations(adapter, migrations)
    if (!migrated || !this.runtime) return

    const afterVersion = getSchemaVersion(adapter)
    if (shouldRaiseCompatibilityGate(beforeVersion, afterVersion)) {
      this.raiseCurrentChatDbCompatibilityGate(afterVersion)
    }
  }

  private raiseCompatibilityGateIfNeeded(schemaVersion: number): void {
    if (!this.runtime) return
    if (shouldRepairCompatibilityGate(schemaVersion)) {
      this.raiseCurrentChatDbCompatibilityGate(schemaVersion)
    }
  }
}

function shouldRaiseCompatibilityGate(beforeVersion: number, afterVersion: number): boolean {
  return CHAT_DB_COMPATIBILITY_RAISES.some(
    (compatibilityRaise) =>
      beforeVersion < compatibilityRaise.migrationVersion && afterVersion >= compatibilityRaise.migrationVersion
  )
}

function shouldRepairCompatibilityGate(schemaVersion: number): boolean {
  return CHAT_DB_COMPATIBILITY_RAISES.some((compatibilityRaise) => schemaVersion >= compatibilityRaise.migrationVersion)
}
