import fs from 'node:fs'
import { validateChatLabJsonl } from '@openchatlab/parser'
import { createChatLabTempDir, removeChatLabTempDir } from '../temp-workspace'
import { appLogger } from '../logging/app-logger'
import { ConnectorError, containedFile, inspectConnector, isRecord, isText, type ConnectorPackage } from './manifest'
import { callConnector, type ConnectorOptions } from './stdio-client'

interface SessionQuery {
  keyword?: string
  cursor?: string
  limit?: number
  type?: 'all' | 'private' | 'group'
}

interface ExportRequest {
  remoteSessionId: string
  mode: 'full' | 'incremental'
  cursor?: string
  since?: number
  limit?: number
}

function parseSession(value: unknown, pkg: ConnectorPackage) {
  if (
    !isRecord(value) ||
    !isText(value.id) ||
    !isText(value.name) ||
    !isText(value.platform) ||
    !pkg.platforms.includes(value.platform) ||
    (value.type !== 'private' && value.type !== 'group')
  )
    throw new ConnectorError('PROTOCOL_ERROR', 'Invalid session.')
  return {
    id: value.id,
    name: value.name,
    platform: value.platform,
    type: value.type,
    messageCount: typeof value.messageCount === 'number' ? value.messageCount : undefined,
    memberCount: typeof value.memberCount === 'number' ? value.memberCount : undefined,
    lastMessageAt: typeof value.lastMessageAt === 'number' ? value.lastMessageAt : undefined,
  }
}

async function validateOutput(
  dir: string,
  result: Record<string, unknown>,
  previousEnd: number | undefined,
  signal?: AbortSignal
) {
  if (!Array.isArray(result.files) || !isRecord(result.stats) || !Number.isSafeInteger(result.stats.exportedMessages))
    throw new ConnectorError('INVALID_OUTPUT')
  const files = result.files.map((file) => containedFile(dir, file, 'INVALID_OUTPUT'))
  if (new Set(files).size !== files.length) throw new ConnectorError('INVALID_OUTPUT', 'Duplicate output file.')
  let messages = 0
  for (const file of files) {
    if (signal?.aborted) throw new ConnectorError('CANCELLED')
    if (!file.endsWith('.jsonl')) throw new ConnectorError('INVALID_OUTPUT', 'Expected a .jsonl file.')
    const { report, firstTimestamp, lastTimestamp } = await validateChatLabJsonl(file)
    if (
      !report.valid ||
      report.version !== '0.0.2' ||
      report.issues.some((issue) => issue.code === 'OUT_OF_ORDER_TIMESTAMP')
    ) {
      const codes = report.issues.slice(0, 5).map((issue) => issue.code)
      throw new ConnectorError('INVALID_OUTPUT', codes.join(', ') || 'Expected ChatLab JSONL 0.0.2.')
    }
    // ID-less occurrence counts reset per file. Only separate exports may replay a boundary second.
    if (previousEnd !== undefined && firstTimestamp !== undefined && firstTimestamp <= previousEnd) {
      throw new ConnectorError('INVALID_OUTPUT', 'Export files and pages must be ordered without splitting a second.')
    }
    previousEnd = lastTimestamp
    messages += report.stats.messageCount
  }
  if (messages !== result.stats.exportedMessages) throw new ConnectorError('INVALID_OUTPUT', 'Message count mismatch.')
  return { files, lastTimestamp: previousEnd }
}

export class ConnectorService {
  readonly pkg: ConnectorPackage

  constructor(private readonly options: ConnectorOptions) {
    this.pkg = inspectConnector(options.directory, options.host.appVersion)
  }

  preflight() {
    return callConnector(this.pkg, this.options, 'preflight', {})
  }

  setupStep(params: Record<string, unknown>) {
    return callConnector(this.pkg, this.options, 'setup.step', params)
  }

  async listSessions(query: SessionQuery = {}) {
    const { sessions, page } = await callConnector(this.pkg, this.options, 'sessions.list', { query })
    if (!Array.isArray(sessions)) throw new ConnectorError('PROTOCOL_ERROR', 'Invalid session list.')
    if (
      page !== undefined &&
      (!isRecord(page) || typeof page.hasMore !== 'boolean' || (page.hasMore && !isText(page.nextCursor)))
    ) {
      throw new ConnectorError('PROTOCOL_ERROR', 'Invalid session page.')
    }
    return {
      sessions: sessions.map((item) => parseSession(item, this.pkg)),
      page: page
        ? { hasMore: page.hasMore, nextCursor: isText(page.nextCursor) ? page.nextCursor : undefined }
        : undefined,
    }
  }

  // Publish a cursor only after every file has been validated and the host writer has succeeded.
  async exportSession(request: ExportRequest, importFile: (file: string) => Promise<number>) {
    const { signal } = this.options
    let cursor = request.cursor
    let previousEnd: number | undefined
    let newMessageCount = 0
    const seen = new Set<string | undefined>()
    const scope = 'connector:' + this.pkg.id
    while (true) {
      seen.add(cursor)
      const dir = createChatLabTempDir('connectors', 'export-')
      try {
        const outputDir = fs.realpathSync(dir)
        const result = await callConnector(this.pkg, this.options, 'session.export', { ...request, cursor, outputDir })
        const { nextCursor, hasMore = false } = result
        if (
          typeof hasMore !== 'boolean' ||
          (nextCursor !== undefined && !isText(nextCursor)) ||
          (hasMore && (!nextCursor || seen.has(nextCursor)))
        )
          throw new ConnectorError('PROTOCOL_ERROR', 'Invalid export cursor.')
        const page = await validateOutput(outputDir, result, previousEnd, signal)
        previousEnd = page.lastTimestamp
        for (const file of page.files) {
          if (signal?.aborted) throw new ConnectorError('CANCELLED')
          newMessageCount += await importFile(file)
        }
        if (signal?.aborted) throw new ConnectorError('CANCELLED')
        if (!hasMore) {
          appLogger.info(scope, 'Connector import complete', { newMessageCount, pages: seen.size })
          return { nextCursor, newMessageCount }
        }
        cursor = nextCursor
      } finally {
        removeChatLabTempDir(dir, 'connectors')
      }
    }
  }
}
