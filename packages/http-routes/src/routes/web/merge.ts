/**
 * Merge routes — shared across CLI, Electron, and CLI Web.
 *
 * Parse supports dual-mode:
 *   - multipart/form-data → file upload (web/CLI)
 *   - application/json { filePath } → local disk path (Electron)
 */

import * as fs from 'fs'
import * as path from 'path'
import type { FastifyInstance } from 'fastify'
import { getRouteTasks } from '../tasks'
import type { MergeRouteContext } from '../../context/merge'
import type { RuntimeRouteContext } from '../../context/runtime'
import {
  streamParseFileInfo,
  checkConflictsFromSources,
  buildMergedOutput,
  serializeChatLabToJsonl,
  exportSessionToJson,
  TempDbReader,
  TempDbWriter,
  deleteTempDatabase,
  createChatLabTempDir,
  removeChatLabTempDir,
} from '@openchatlab/node-runtime'
import type { MergerDataSource } from '@openchatlab/node-runtime'
import { sessionNotFound } from '../../errors'

type MergeRoutesContext = Pick<RuntimeRouteContext, 'dbManager'> & MergeRouteContext

function ensureDb(ctx: MergeRoutesContext, sessionId: string) {
  const db = ctx.dbManager.open(sessionId)
  if (!db) throw sessionNotFound(sessionId)
  return db
}

function removeMergeDirectory(directory: string): void {
  try {
    removeChatLabTempDir(directory, 'merge')
  } catch {
    // A cleanup error must not mask the original result.
  }
}

function writeMergeFile(prefix: 'upload-' | 'import-', filename: string, content: string | Buffer) {
  const tmpDir = createChatLabTempDir('merge', prefix)
  try {
    const tmpPath = path.join(tmpDir, path.basename(filename))
    fs.writeFileSync(tmpPath, content)
    return { tmpDir, tmpPath }
  } catch (error) {
    removeMergeDirectory(tmpDir)
    throw error
  }
}

export function registerMergeRoutes(server: FastifyInstance, ctx: MergeRoutesContext): void {
  const { dbManager, mergeSessionCache: mergeCache, streamImport } = ctx
  if (!mergeCache) return
  const run = getRouteTasks(server)

  const storePreview = (filename: string, tempDbPath: string) => {
    try {
      return mergeCache.store(filename, tempDbPath)
    } catch (error) {
      deleteTempDatabase(tempDbPath)
      throw error
    }
  }

  // ── parse (dual-mode) ──────────────────────────────────────────────

  server.post('/_web/merge/parse', (request, reply) =>
    run(reply, async () => {
      const contentType = request.headers['content-type'] || ''
      let uploadDir: string | undefined
      try {
        let filePath: string
        if (contentType.includes('multipart/form-data')) {
          const data = await (request as any).file()
          if (!data) return reply.code(400).send({ error: 'No file uploaded' })

          const chunks: Buffer[] = []
          for await (const chunk of data.file) {
            chunks.push(chunk)
          }
          const upload = writeMergeFile('upload-', data.filename || 'upload', Buffer.concat(chunks))
          filePath = upload.tmpPath
          uploadDir = upload.tmpDir
        } else {
          const body = request.body as { filePath?: string }
          if (!body?.filePath) return reply.code(400).send({ error: 'Missing filePath in body' })
          if (!fs.existsSync(body.filePath)) return reply.code(400).send({ error: 'File not found' })
          filePath = body.filePath
        }
        const result = await streamParseFileInfo(filePath, {
          createTempDatabase(sourceFilePath: string) {
            return mergeCache.createTempDatabase(path.basename(sourceFilePath))
          },
          onProgress() {
            /* HTTP parse has no progress stream */
          },
        })

        const filename = path.basename(filePath)
        const handle = storePreview(filename, result.tempDbPath)

        return {
          handle,
          name: result.name,
          format: result.format,
          platform: result.platform,
          messageCount: result.messageCount,
          memberCount: result.memberCount,
          fileSize: result.fileSize,
        }
      } finally {
        if (uploadDir) removeMergeDirectory(uploadDir)
      }
    })
  )

  // ── conflicts ──────────────────────────────────────────────────────

  server.post<{ Body: { handles: string[] } }>('/_web/merge/conflicts', async (request, reply) => {
    const { handles } = request.body as { handles?: string[] }
    if (!handles || !Array.isArray(handles) || handles.length === 0) {
      return reply.code(400).send({ error: 'Missing or empty handles array' })
    }

    const readers: TempDbReader[] = []
    try {
      const dataSources: Array<{ source: MergerDataSource; filename: string }> = []
      for (const handle of handles) {
        const entry = mergeCache.openReader(handle)
        if (!entry) return reply.code(404).send({ error: `Handle not found: ${handle}` })
        readers.push(entry.reader)
        dataSources.push({ source: entry.reader.toDataSource(), filename: entry.filename })
      }
      return checkConflictsFromSources(dataSources)
    } finally {
      for (const r of readers) r.close()
    }
  })

  // ── execute ────────────────────────────────────────────────────────

  server.post<{
    Body: {
      handles: string[]
      outputName: string
      format?: 'json' | 'jsonl'
      andImport?: boolean
      sessionGapThreshold?: number
    }
  }>('/_web/merge/execute', (request, reply) =>
    run(reply, async () => {
      const { handles, outputName, format = 'json', andImport, sessionGapThreshold } = request.body
      if (!handles || !Array.isArray(handles) || handles.length === 0) {
        return reply.code(400).send({ error: 'Missing handles' })
      }
      if (!outputName) {
        return reply.code(400).send({ error: 'Missing outputName' })
      }

      const readers: TempDbReader[] = []
      let completed = false
      try {
        const dataSources: Array<{ source: MergerDataSource; filename: string }> = []
        for (const handle of handles) {
          const entry = mergeCache.openReader(handle)
          if (!entry) return reply.code(404).send({ error: `Handle not found: ${handle}` })
          readers.push(entry.reader)
          dataSources.push({ source: entry.reader.toDataSource(), filename: entry.filename })
        }

        const merged = buildMergedOutput(dataSources, outputName)

        let sessionId: string | undefined
        if (andImport) {
          if (!streamImport) {
            return reply.code(501).send({ error: 'Import not available on this server' })
          }
          const jsonData = JSON.stringify(merged.chatLabData)
          const safeName = path.basename(outputName).replace(/[/\\?%*:|"<>]/g, '_') || 'merged'
          const { tmpDir, tmpPath } = writeMergeFile('import-', `${safeName}.json`, jsonData)

          try {
            const importResult = await streamImport(dbManager, tmpPath, {
              sessionGapThreshold,
              expectedMessageCount: merged.chatLabData.messages.length,
            })
            sessionId = importResult.sessionId
          } finally {
            removeMergeDirectory(tmpDir)
          }
        }

        const data =
          format === 'jsonl' ? Array.from(serializeChatLabToJsonl(merged.chatLabData)).join('\n') : merged.chatLabData
        completed = true
        return { success: true, sessionId, data }
      } finally {
        for (const r of readers) r.close()
        if (completed) {
          for (const handle of handles) mergeCache.delete(handle)
        }
      }
    })
  )

  // ── clear ──────────────────────────────────────────────────────────

  server.post<{ Body: { handle?: string } }>('/_web/merge/clear', async (request, reply) => {
    const handle = request.body?.handle
    if (typeof handle !== 'string' || !handle) return reply.code(400).send({ error: 'Missing merge handle' })
    mergeCache.delete(handle)
    return { success: true }
  })

  // ── export sessions for merge ──────────────────────────────────────

  server.post<{
    Body: { sessionIds: string[] }
  }>('/_web/sessions/export-for-merge', (request, reply) =>
    run(reply, async () => {
      const { sessionIds } = request.body as { sessionIds?: string[] }
      if (!sessionIds || !Array.isArray(sessionIds) || sessionIds.length === 0) {
        return reply.code(400).send({ error: 'Missing sessionIds' })
      }

      const handles: Array<{ sessionId: string; handle: string }> = []
      let completed = false
      try {
        for (const sid of sessionIds) {
          const exported = exportSessionToJson(ensureDb(ctx, sid))
          const temp = mergeCache.createTempDatabase(exported.meta.name)
          await TempDbWriter.write(temp, (writer) => {
            writer.writeMeta(exported.meta)
            writer.writeMembers(exported.members)
            writer.writeMessages(
              exported.messages.map(({ sender, accountName, groupNickname, ...message }) => ({
                ...message,
                senderPlatformId: sender,
                senderAccountName: accountName,
                senderGroupNickname: groupNickname,
              }))
            )
          })
          const handle = storePreview(exported.meta.name, temp.tempDbPath)
          handles.push({ sessionId: sid, handle })
        }
        completed = true
        return { success: true, handles }
      } finally {
        if (!completed) {
          for (const { handle } of handles) mergeCache.delete(handle)
        }
      }
    })
  )
}
