import * as fs from 'node:fs'
import * as path from 'node:path'
import { ZipArchiveReader } from './archive-reader'
import { ArchiveImportError } from './errors'
import { GoogleChatTakeoutResolver } from './google-chat-resolver'
import type { ArchiveResolver, PreparedImportSource } from './types'
import { ImportSourceManager, type ImportSourceOptions } from '../source-manager'

export interface ArchiveImportSourceManagerOptions extends ImportSourceOptions {
  resolvers?: ArchiveResolver[]
}

export class ArchiveImportSourceManager extends ImportSourceManager {
  private readonly resolvers: ArchiveResolver[]
  constructor(options: ArchiveImportSourceManagerOptions = {}) {
    super(options)
    this.resolvers = options.resolvers ?? [new GoogleChatTakeoutResolver()]
  }

  prepareLocalArchive(archivePath: string): Promise<PreparedImportSource> {
    return this.prepareArchive(archivePath, false)
  }

  prepareOwnedArchive(archivePath: string): Promise<PreparedImportSource> {
    return this.prepareArchive(archivePath, true)
  }

  private async prepareArchive(archivePath: string, ownsArchive: boolean): Promise<PreparedImportSource> {
    return this.prepareSource(
      async () => {
        const reader = new ZipArchiveReader(archivePath)
        const original = fs.statSync(archivePath)
        const entries = await reader.listEntries()
        const matches = this.resolvers.filter((resolver) => resolver.detect(entries))
        if (matches.length !== 1) {
          throw new ArchiveImportError(
            'error.archive_unsupported',
            matches.length === 0 ? 'Unsupported archive format' : 'Archive matches multiple import formats'
          )
        }

        const resolver = matches[0]
        const chats = await resolver.scan(reader)

        return {
          descriptor: { kind: 'archive' as const, formatId: resolver.id, platform: resolver.platform, chats },
          source: {
            kind: 'archive',
            withChat: async (chatId, handler) => {
              const chat = chats.find((item) => item.chatId === chatId)
              if (!chat)
                throw new ArchiveImportError(
                  'error.google_chat_conversation_incomplete',
                  'Archive conversation was not found'
                )
              if (!ownsArchive) {
                const current = fs.statSync(archivePath, { throwIfNoEntry: false })
                if (!current || current.size !== original.size || current.mtimeMs !== original.mtimeMs)
                  throw new ArchiveImportError('error.import_source_expired', 'Local archive changed')
              }
              const dir = fs.mkdtempSync(path.join(this.tempRoot, 'materialized-'))
              try {
                const materialized = await resolver.materialize(new ZipArchiveReader(archivePath), chat, dir)
                return await handler(materialized.manifestPath)
              } finally {
                this.removePath(dir)
              }
            },
          },
        }
      },
      () => {
        if (ownsArchive) this.removePath(archivePath)
      }
    )
  }

  withMaterializedChat<T>(sourceId: string, chatId: string, handler: (manifestPath: string) => Promise<T>): Promise<T> {
    return this.withSource(sourceId, (source) => {
      if (source.kind !== 'archive')
        throw new ArchiveImportError('error.archive_unsupported', 'Archive source required')
      return source.withChat(chatId, handler)
    })
  }
}
