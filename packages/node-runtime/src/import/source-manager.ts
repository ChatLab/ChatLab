import * as fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { detectFormat, scanMultiChatFile, type MultiChatInfo } from '@openchatlab/parser'
import { ArchiveImportError } from './archive/errors'
import { createChatLabTempDir, removeChatLabTempDir } from '../temp-workspace'
import { appLogger } from '../logging/app-logger'

export interface ImportSourceOptions {
  tempRoot?: string
  ttlMs?: number
  now?: () => number
}

type Source =
  | { kind: 'file'; filePath: string; multiChat: boolean; chats: MultiChatInfo[] }
  | { kind: 'archive'; withChat<T>(chatId: string, handler: (path: string) => Promise<T>): Promise<T> }

interface SourceRecord {
  source: Source
  dispose: () => void
  expiresAt: number
  activeUses: number
  timer: NodeJS.Timeout
}

/** One registry per host. Removing a handle prevents new readers without interrupting active ones. */
export class ImportSourceManager {
  private readonly records = new Map<string, SourceRecord>()
  private readonly expiredSourceIds = new Set<string>()
  private readonly pending = new Set<Promise<unknown>>()
  private closing?: Promise<void>
  protected readonly tempRoot: string
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(options: ImportSourceOptions = {}) {
    this.tempRoot = options.tempRoot ?? createChatLabTempDir('imports', 'sources-')
    this.ttlMs = options.ttlMs ?? 30 * 60 * 1000
    this.now = options.now ?? Date.now
    fs.mkdirSync(this.tempRoot, { recursive: true })
  }

  prepareOwnedFile(filePath: string, uploadDir: string) {
    return this.prepareSource(
      async () => {
        const detected = detectFormat(filePath)
        const format = detected && {
          id: detected.id,
          name: detected.name,
          platform: detected.platform,
          extensions: detected.extensions,
          multiChat: detected.multiChat,
        }
        const chats = detected?.multiChat ? await scanMultiChatFile(filePath) : []
        return {
          source: { kind: 'file', filePath, multiChat: !!detected?.multiChat, chats },
          descriptor: { kind: 'file' as const, format, chats },
        }
      },
      () => removeChatLabTempDir(uploadDir, 'imports')
    )
  }

  protected async prepareSource<D>(load: () => Promise<{ source: Source; descriptor: D }>, dispose: () => void) {
    if (this.closing) {
      this.cleanup(dispose)
      throw this.unavailable()
    }
    return this.track(async () => {
      try {
        await this.cleanupExpired()
        const { source, descriptor } = await load()
        if (this.closing) throw this.unavailable()
        const sourceId = randomUUID()
        const expiresAt = this.now() + this.ttlMs
        const timer = setTimeout(() => this.retire(sourceId, true), this.ttlMs).unref()
        this.records.set(sourceId, { source, dispose, expiresAt, activeUses: 0, timer })
        return { ...descriptor, sourceId, expiresAt }
      } catch (error) {
        this.cleanup(dispose)
        throw error
      }
    })
  }

  async withSource<T>(sourceId: string, handler: (source: Source) => Promise<T>): Promise<T> {
    const record = this.records.get(sourceId)
    if (!record) throw this.unavailable(sourceId)
    const now = this.now()
    if (now >= record.expiresAt) {
      this.retire(sourceId, true)
      throw this.unavailable(sourceId)
    }
    record.expiresAt = now + this.ttlMs
    record.timer.refresh()
    record.activeUses++
    return this.track(async () => {
      try {
        return await handler(record.source)
      } finally {
        record.activeUses--
        if (!record.activeUses && !this.records.has(sourceId)) this.cleanup(record.dispose)
      }
    })
  }

  async release(sourceId: string): Promise<void> {
    this.retire(sourceId, false)
  }

  async cleanupExpired(now = this.now()): Promise<number> {
    let removed = 0
    for (const [id, record] of this.records) {
      if (record.expiresAt > now) continue
      this.retire(id, true)
      removed++
    }
    return removed
  }

  close(): Promise<void> {
    if (!this.closing) {
      for (const id of this.records.keys()) this.retire(id, false)
      this.closing = Promise.allSettled(this.pending).then(() => this.removePath(this.tempRoot))
    }
    return this.closing
  }

  private async track<T>(run: () => Promise<T>): Promise<T> {
    const task = Promise.resolve().then(run)
    this.pending.add(task)
    try {
      return await task
    } finally {
      this.pending.delete(task)
    }
  }

  private retire(id: string, expired: boolean) {
    const record = this.records.get(id)
    if (!record) return
    this.records.delete(id)
    clearTimeout(record.timer)
    if (expired) this.expiredSourceIds.add(id)
    if (!record.activeUses) this.cleanup(record.dispose)
  }

  private unavailable(id?: string) {
    return new ArchiveImportError(
      id && this.expiredSourceIds.has(id) ? 'error.import_source_expired' : 'error.import_source_not_found',
      'Import source unavailable'
    )
  }

  private cleanup(dispose: () => void) {
    try {
      dispose()
    } catch (error) {
      appLogger.warn('import', 'Failed to remove temporary import data', error)
    }
  }

  protected removePath(targetPath: string) {
    this.cleanup(() => fs.rmSync(targetPath, { recursive: true, force: true }))
  }
}
