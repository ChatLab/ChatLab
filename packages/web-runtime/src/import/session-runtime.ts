import {
  CHAT_DB_INDEXES,
  CHAT_DB_TABLES,
  createMessageDedupState,
  registerMessageAndCheckDuplicate,
  generateSessionIndex,
  normalizeSessionGapThreshold,
  getBrowserWordFrequency as queryBrowserWordFrequency,
  getClusterGraph as queryClusterGraph,
  getLanguagePreferenceAnalysis as queryLanguagePreferenceAnalysis,
  getMembersWithAliases as queryMembersWithAliases,
  getMentionAnalysis as queryMentionAnalysis,
  getGroupRelationshipGalaxy as queryGroupRelationshipGalaxy,
  getAvailableYears as queryAvailableYears,
  getDailyOverview,
  getPrivateAchievements,
  getMessageContext,
  getReportMessages,
  getHourlyActivity as queryHourlyActivity,
  getLongMessageCount as queryLongMessageCount,
  getMemberActivity as queryMemberActivity,
  getMemberMonthlyTrend as queryMemberMonthlyTrend,
  getMessageLengthDistribution as queryMessageLengthDistribution,
  getMessageTypeStats as queryMessageTypeStats,
  getMonthlyActivity as queryMonthlyActivity,
  getRelationshipStats as queryRelationshipStats,
  getJourneyStats as queryJourneyStats,
  getTextLengthPercentiles as queryTextLengthPercentiles,
  getTextStats as queryTextStats,
  getTimeRange as queryTimeRange,
  getWeekdayActivity as queryWeekdayActivity,
  getTimeDistribution as queryTimeDistribution,
  getYearlyActivity as queryYearlyActivity,
  aggregateTimeInvestmentFacts,
  getTimeInvestmentSessionFacts,
  hasSessionIndex,
  hasTable,
  writeParseResultToDb,
  type AchievementResult,
  type ClusterGraphData,
  type ClusterGraphOptions,
  type DailyOverview,
  type HourlyActivity,
  type MemberActivity,
  type MemberMonthlyTrend,
  type MemberWithAliases,
  type MessageLengthDistribution,
  type MessageTypeStats,
  type MonthlyActivity,
  type RelationshipOptions,
  type RelationshipStats,
  type JourneyStats,
  type TextLengthPercentiles,
  type TextStats,
  type WeekdayActivity,
  type TimeDistribution,
  type WordFrequencyParams,
  type YearlyActivity,
  type TimeInvestmentSessionFacts,
} from '@openchatlab/core'
import type {
  AnnualSummaryRange,
  ChatType,
  GroupRelationshipGalaxyData,
  TimeInvestmentResponse,
} from '@openchatlab/shared-types'
import { PARSER_FORMAT_IDS } from '@openchatlab/parser/browser'
import { WebRuntimeError } from '../runtime-error'
import type { WorkspaceDatabasePort, WorkspaceDatabaseStage } from '../storage/workspace-database'
import {
  detectBrowserImportFormat,
  parseBrowserImportSource,
  scanBrowserMultiChatSource,
  type BrowserImportFormatId,
  type BrowserImportLogEvent,
  type BrowserImportParseResult,
  type BrowserParseSource,
} from './browser-parser'
import { BrowserSessionCatalog, type BrowserSessionCatalogItem } from './session-catalog'
import { sessionDatabaseFilename, validateSessionId } from './session-paths'

export type { WorkspaceDatabasePort } from '../storage/workspace-database'
export { sessionDatabaseFilename } from './session-paths'

export interface BrowserImportProgress {
  stage: 'detecting' | 'parsing' | 'catalog' | 'saving' | 'done'
  progress: number
  messagesProcessed?: number
}

export interface BrowserSessionImportOptions {
  formatId?: BrowserImportFormatId
  chatIndex?: number
  sessionGapThreshold?: number
  signal?: AbortSignal
  checkCancelled?: () => void
  onDatabaseStage?: (stage: WorkspaceDatabaseStage) => void
  onProgress?: (progress: BrowserImportProgress) => void
  onLog?: (event: BrowserImportLogEvent) => void
}

export interface BrowserSessionImportResult {
  sessionId: string
  formatId: BrowserImportFormatId
  messageCount: number
  memberCount: number
  skippedCount: number
}

export interface BrowserTimeFilter {
  startTs?: number
  endTs?: number
  memberId?: number | null
}

export interface BrowserImportFormatInfo {
  id: BrowserImportFormatId
  name: string
  platform: string
  extensions: string[]
  multiChat?: boolean
}

export interface BrowserMultiChatEntry {
  index: number
  name: string
  type: string
  id: number
  messageCount: number
}

interface BrowserSessionRuntimeOptions {
  createSessionId?: () => string
  now?: () => number
}

const SUPPORTED_FORMATS: BrowserImportFormatInfo[] = [
  { id: 'chatlab', name: 'ChatLab JSON', platform: 'unknown', extensions: ['.json'] },
  { id: 'chatlab-jsonl', name: 'ChatLab JSONL', platform: 'unknown', extensions: ['.jsonl'] },
  { id: 'weflow', name: 'WeFlow JSON', platform: 'weixin', extensions: ['.json'] },
  { id: PARSER_FORMAT_IDS.WHATSAPP_NATIVE, name: 'WhatsApp TXT', platform: 'whatsapp', extensions: ['.txt'] },
  { id: PARSER_FORMAT_IDS.LINE_NATIVE, name: 'LINE TXT', platform: 'line', extensions: ['.txt'] },
  { id: PARSER_FORMAT_IDS.QQ_NATIVE, name: 'QQ TXT', platform: 'qq', extensions: ['.txt'] },
  {
    id: PARSER_FORMAT_IDS.TELEGRAM_NATIVE,
    name: 'Telegram JSON',
    platform: 'telegram',
    extensions: ['.json'],
    multiChat: true,
  },
  {
    id: PARSER_FORMAT_IDS.TELEGRAM_NATIVE_SINGLE,
    name: 'Telegram JSON',
    platform: 'telegram',
    extensions: ['.json'],
  },
]
const SYSTEM_SENDER_ID = 'SYSTEM'
const SYSTEM_MEMBER_NAME = '系统消息'
const CHATLAB_FORMATS = new Set<string>([PARSER_FORMAT_IDS.CHATLAB, PARSER_FORMAT_IDS.CHATLAB_JSONL])

// Bump when achievement rules or the serialized result shape change.
const ACHIEVEMENT_CACHE_VERSION = 1

export class BrowserSessionRuntime {
  private readonly catalog: BrowserSessionCatalog
  private readonly createSessionId: () => string
  private readonly now: () => number

  constructor(
    private readonly database: WorkspaceDatabasePort,
    options: BrowserSessionRuntimeOptions = {}
  ) {
    this.catalog = new BrowserSessionCatalog(database)
    this.createSessionId = options.createSessionId ?? defaultSessionId
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000))
  }

  detectFormat(source: BrowserParseSource): Promise<BrowserImportFormatId | null> {
    return detectBrowserImportFormat(source)
  }

  getSupportedFormats(): BrowserImportFormatInfo[] {
    return SUPPORTED_FORMATS.map((format) => ({ ...format, extensions: [...format.extensions] }))
  }

  scanMultiChatSource(
    source: BrowserParseSource,
    options: Pick<BrowserSessionImportOptions, 'checkCancelled'> = {}
  ): Promise<BrowserMultiChatEntry[]> {
    return scanBrowserMultiChatSource(source, options)
  }

  async importSource(
    source: BrowserParseSource,
    options: BrowserSessionImportOptions = {}
  ): Promise<BrowserSessionImportResult> {
    options.onProgress?.({ stage: 'detecting', progress: 0 })
    const formatId = options.formatId ?? (await this.detectFormat(source))
    if (!formatId || !SUPPORTED_FORMATS.some((format) => format.id === formatId)) {
      throw new WebRuntimeError('UNSUPPORTED_IMPORT_FORMAT', 'Unsupported Web WASM import format')
    }
    options.checkCancelled?.()

    const parsed = await parseBrowserImportSource(source, {
      formatId,
      chatIndex: options.chatIndex,
      checkCancelled: options.checkCancelled,
      onProgress: (progress) => options.onProgress?.(progress),
      onLog: options.onLog,
    })
    options.checkCancelled?.()
    const usesReservedSystemSender = CHATLAB_FORMATS.has(formatId)
    const dedup = createMessageDedupState([], [], [], {
      preserveFallbackMultiplicity: formatId === PARSER_FORMAT_IDS.WEFLOW,
    })
    let skippedInvalidTimestampCount = 0
    let duplicateCount = 0
    const messages: BrowserImportParseResult['messages'] = []
    for (const message of parsed.messages) {
      const timestamp = normalizeImportTimestamp(message.timestamp)
      if (timestamp === null) {
        skippedInvalidTimestampCount++
        continue
      }
      const normalizedMessage = usesReservedSystemSender ? normalizeSystemMessage(message) : message
      const normalized =
        timestamp === normalizedMessage.timestamp ? normalizedMessage : { ...normalizedMessage, timestamp }
      if (registerMessageAndCheckDuplicate(normalized, dedup)) {
        duplicateCount++
        continue
      }
      messages.push(normalized)
    }
    if (messages.length === 0) {
      throw new WebRuntimeError('EMPTY_IMPORT_FILE', 'The import file does not contain any messages')
    }
    if (skippedInvalidTimestampCount > 0) {
      options.onLog?.({
        level: 'info',
        message: 'Invalid browser import timestamps skipped',
        data: { formatId, skippedCount: skippedInvalidTimestampCount },
      })
    }
    if (duplicateCount > 0) {
      options.onLog?.({
        level: 'info',
        message: 'Duplicate browser import messages skipped',
        data: { formatId, duplicateCount },
      })
    }
    const members = mergeInferredMembers(parsed, messages)
    const memberCount = usesReservedSystemSender
      ? members.filter((member) => member.platformId !== SYSTEM_SENDER_ID).length
      : members.length

    const sessionId = this.createSessionId()
    validateSessionId(sessionId)
    const filename = sessionDatabaseFilename(sessionId)
    const importedAt = this.now()
    const item: BrowserSessionCatalogItem = {
      id: sessionId,
      name: parsed.meta.name,
      platform: parsed.meta.platform,
      type: parsed.meta.type,
      importedAt,
      messageCount: messages.length,
      memberCount,
      groupId: parsed.meta.groupId ?? null,
      groupAvatar: parsed.meta.groupAvatar ?? null,
      ownerId: parsed.meta.ownerId ?? null,
      lastMessageTs: messages.reduce<number | null>(
        (latest, message) => (latest === null || message.timestamp > latest ? message.timestamp : latest),
        null
      ),
      formatId,
    }

    return this.database.withWorkspaceLease(
      async () => {
        const existingCount = await this.catalog.count()
        await this.database.ensureCapacity(Math.max(8, (existingCount + 2) * 3))
        await this.catalog.beginImport(item)
        options.onProgress?.({ stage: 'catalog', progress: 0.55, messagesProcessed: messages.length })

        try {
          options.checkCancelled?.()
          options.onProgress?.({ stage: 'saving', progress: 0.6, messagesProcessed: 0 })
          const stats = await this.database.withDatabase(filename, CHAT_DB_TABLES, (db) => {
            const result = writeParseResultToDb(db, parsed.meta, members, messages)
            // Optional marker in this new browser session only. Existing imports remain readable.
            const skippedCount = result.skippedCount + skippedInvalidTimestampCount
            if (parsed.meta.type === 'private' && skippedCount > 0) {
              db.exec('CREATE TABLE browser_import_gaps (skipped INTEGER NOT NULL)')
              db.prepare('INSERT INTO browser_import_gaps (skipped) VALUES (?)').run(skippedCount)
            }
            db.exec(CHAT_DB_INDEXES)
            generateSessionIndex(db, normalizeSessionGapThreshold(options.sessionGapThreshold))
            return {
              ...result,
              memberCount,
              skippedCount,
            }
          })
          options.checkCancelled?.()
          await this.catalog.completeImport(sessionId, stats)
          options.onProgress?.({ stage: 'done', progress: 1, messagesProcessed: stats.messageCount })
          return { sessionId, formatId, ...stats }
        } catch (error) {
          await Promise.allSettled([this.database.deleteDatabase(filename), this.catalog.abortImport(sessionId)])
          throw error
        }
      },
      options.onDatabaseStage,
      options.signal
    )
  }

  listSessions(onStage?: (stage: WorkspaceDatabaseStage) => void): Promise<BrowserSessionCatalogItem[]> {
    return this.catalog.list(onStage)
  }

  getSession(id: string): Promise<BrowserSessionCatalogItem | null> {
    validateSessionId(id)
    return this.catalog.get(id)
  }

  async deleteSession(id: string): Promise<boolean> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) return false
    await this.database.deleteDatabase(sessionDatabaseFilename(id))
    await this.catalog.deleteRow(id)
    if (this.achievementCache?.id === id) this.achievementCache = undefined
    return true
  }

  renameSession(id: string, newName: string): Promise<boolean> {
    validateSessionId(id)
    const name = newName.trim()
    if (!name) throw new WebRuntimeError('INVALID_SESSION_NAME', 'Session name must not be empty')
    if (name.length > 200) throw new WebRuntimeError('INVALID_SESSION_NAME', 'Session name is too long')
    return this.catalog.rename(id, name)
  }

  async getHourlyActivity(id: string, filter?: BrowserTimeFilter): Promise<HourlyActivity[]> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryHourlyActivity(db, filter)
    )
  }

  async getDailyActivity(id: string, filter?: BrowserTimeFilter): Promise<DailyOverview[]> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) => getDailyOverview(db, filter))
  }

  private achievementCache?: { id: string; key: string; result: AchievementResult }

  async getPrivateAchievements(id: string, year?: number, check?: () => void) {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session || session.type !== 'private')
      throw new WebRuntimeError('SESSION_NOT_FOUND', 'Private session required')
    const format = session.formatId
    const telegram = format === PARSER_FORMAT_IDS.TELEGRAM_NATIVE || format === PARSER_FORMAT_IDS.TELEGRAM_NATIVE_SINGLE
    const scope = year === undefined ? 'all' : String(year)
    const key = JSON.stringify([
      ACHIEVEMENT_CACHE_VERSION,
      format,
      id,
      session.importedAt,
      session.messageCount,
      session.lastMessageTs,
      year,
      new Date().toDateString(),
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ])
    check?.()
    // Future-dated messages can enter the query window before the next local day.
    const cacheable = (session.lastMessageTs ?? 0) <= Date.now() / 1000
    if (cacheable && this.achievementCache?.key === key) return this.achievementCache.result
    const result = await this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, async (db) => {
      check?.()
      if (cacheable) {
        try {
          db.exec(`CREATE TABLE IF NOT EXISTS browser_analysis_cache (
            analysis TEXT NOT NULL, scope TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
            PRIMARY KEY (analysis, scope)
          )`)
          const row = db
            .prepare(
              "SELECT result FROM browser_analysis_cache WHERE analysis = 'achievements' AND scope = ? AND fingerprint = ?"
            )
            .get(scope, key)
          if (typeof row?.result === 'string') {
            const cached: AchievementResult = JSON.parse(row.result)
            if (
              cached.incomplete === false &&
              Array.isArray(cached.members) &&
              (year === undefined || !cached.members.length || Array.isArray(cached.moments?.memberIds)) &&
              Array.isArray(cached.awards) &&
              cached.awards.every(
                (a) =>
                  typeof a?.id === 'string' &&
                  typeof a.value === 'number' &&
                  typeof a.person === 'number' &&
                  typeof a.day === 'number'
              )
            )
              return cached
          }
        } catch {
          // An unavailable or damaged cache must not block the source query.
        }
      }
      const computed = await getPrivateAchievements(
        db,
        {
          gaps: hasTable(db, 'browser_import_gaps'),
          seconds: telegram,
          telegram,
          whatsapp: format === PARSER_FORMAT_IDS.WHATSAPP_NATIVE,
          events: CHATLAB_FORMATS.has(format),
        },
        year,
        check
      )
      check?.()
      if (cacheable && !computed.incomplete) {
        try {
          db.prepare(
            "INSERT OR REPLACE INTO browser_analysis_cache (analysis, scope, fingerprint, result) VALUES ('achievements', ?, ?, ?)"
          ).run(scope, key, JSON.stringify(computed))
        } catch {
          // Keep the computed result available even when storage is full.
        }
      }
      return computed
    })
    check?.()
    if (cacheable && !result.incomplete) this.achievementCache = { id, key, result }
    return result
  }

  async getAchievementContext(id: string, messageId: number) {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (session?.type !== 'private') throw new WebRuntimeError('SESSION_NOT_FOUND', 'Private session required')
    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) => {
      const rows = getMessageContext(db, [messageId], 3)
      if (!rows.some((row) => row.id === messageId)) return []
      return rows.map(({ id, senderName, timestamp, content, type }) => ({ id, senderName, timestamp, content, type }))
    })
  }

  async getReportMessages(id: string, range: Parameters<typeof getReportMessages>[1]) {
    return this.withSessionDatabase(id, (db) => getReportMessages(db, range))
  }

  async getWeekdayActivity(id: string, filter?: BrowserTimeFilter): Promise<WeekdayActivity[]> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryWeekdayActivity(db, filter)
    )
  }

  async getTimeDistribution(id: string, filter?: BrowserTimeFilter): Promise<TimeDistribution> {
    return this.withSessionDatabase(id, (db) => queryTimeDistribution(db, filter))
  }

  async getTimeRange(id: string): Promise<{ start: number; end: number } | null> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) => queryTimeRange(db))
  }

  async getAvailableYears(id: string): Promise<number[]> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) => queryAvailableYears(db))
  }

  async getMemberActivity(id: string, filter?: BrowserTimeFilter): Promise<MemberActivity[]> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryMemberActivity(db, filter)
    )
  }

  async getMessageTypeDistribution(id: string, filter?: BrowserTimeFilter): Promise<MessageTypeStats[]> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryMessageTypeStats(db, filter)
    )
  }

  async getMessageLengthDistribution(id: string, filter?: BrowserTimeFilter): Promise<MessageLengthDistribution> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryMessageLengthDistribution(db, filter)
    )
  }

  async getTextStats(id: string, filter?: BrowserTimeFilter): Promise<TextStats> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) => queryTextStats(db, filter))
  }

  async getLongMessageCount(id: string, filter?: BrowserTimeFilter, minLength?: number): Promise<number> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryLongMessageCount(db, filter, minLength)
    )
  }

  async getTextLengthPercentiles(id: string, filter?: BrowserTimeFilter): Promise<TextLengthPercentiles> {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)

    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, (db) =>
      queryTextLengthPercentiles(db, filter)
    )
  }

  async getMonthlyActivity(id: string, filter?: BrowserTimeFilter): Promise<MonthlyActivity[]> {
    return this.withSessionDatabase(id, (db) => queryMonthlyActivity(db, filter))
  }

  async getYearlyActivity(id: string, filter?: BrowserTimeFilter): Promise<YearlyActivity[]> {
    return this.withSessionDatabase(id, (db) => queryYearlyActivity(db, filter))
  }

  async getMemberMonthlyTrend(id: string, filter?: BrowserTimeFilter): Promise<MemberMonthlyTrend[]> {
    return this.withSessionDatabase(id, (db) => queryMemberMonthlyTrend(db, filter))
  }

  async getMembers(id: string): Promise<MemberWithAliases[]> {
    return this.withSessionDatabase(id, queryMembersWithAliases)
  }

  async getMentionAnalysis(id: string, filter?: BrowserTimeFilter) {
    return this.withSessionDatabase(id, (db) => queryMentionAnalysis(db, filter))
  }

  async getGroupRelationshipGalaxy(id: string, filter?: BrowserTimeFilter): Promise<GroupRelationshipGalaxyData> {
    return this.withSessionDatabase(id, (db) => queryGroupRelationshipGalaxy(db, filter))
  }

  async getClusterGraph(
    id: string,
    filter?: BrowserTimeFilter,
    options?: ClusterGraphOptions
  ): Promise<ClusterGraphData> {
    return this.withSessionDatabase(id, (db) => queryClusterGraph(db, filter, options))
  }

  async getRelationshipStats(
    id: string,
    filter?: BrowserTimeFilter,
    options?: RelationshipOptions
  ): Promise<RelationshipStats> {
    return this.withSessionDatabase(id, (db) => {
      if (!hasSessionIndex(db)) generateSessionIndex(db)
      return queryRelationshipStats(db, filter, options)
    })
  }

  async getJourneyStats(id: string, filter?: BrowserTimeFilter, annualReport?: boolean): Promise<JourneyStats> {
    return this.withSessionDatabase(id, (db) => {
      if (annualReport) {
        return queryJourneyStats(db, filter, { gaps: hasTable(db, 'browser_import_gaps') })
      }
      if (!hasSessionIndex(db)) generateSessionIndex(db)
      return queryJourneyStats(db, filter)
    })
  }

  async getLanguagePreferenceAnalysis(id: string, locale: string, filter?: BrowserTimeFilter) {
    return this.withSessionDatabase(id, (db) => queryLanguagePreferenceAnalysis(db, { locale, timeFilter: filter }))
  }

  async getWordFrequency(
    id: string,
    params: Omit<WordFrequencyParams, 'sessionId'>,
    options?: Parameters<typeof queryBrowserWordFrequency>[2]
  ) {
    return this.withSessionDatabase(id, (db) => queryBrowserWordFrequency(db, { ...params, sessionId: id }, options))
  }

  async getTimeInvestment(range: AnnualSummaryRange): Promise<TimeInvestmentResponse> {
    const sessions = await this.catalog.list()
    const facts: TimeInvestmentSessionFacts[] = []
    for (const session of sessions) {
      try {
        const sessionFacts = await this.database.withDatabase(
          sessionDatabaseFilename(session.id),
          CHAT_DB_TABLES,
          (db) => getTimeInvestmentSessionFacts(db, session.id, range)
        )
        facts.push(
          sessionFacts.kind === 'analyzed'
            ? {
                ...sessionFacts,
                sessionName: session.name,
                platform: session.platform,
                chatType: session.type as ChatType,
              }
            : sessionFacts
        )
      } catch {
        facts.push({ kind: 'failed', availableDataYears: [] })
      }
    }
    const data = aggregateTimeInvestmentFacts(facts, range)
    const now = Date.now()
    return {
      range,
      ...data,
      cache: { status: 'fresh', computedAt: now },
      task: {
        id: null,
        status: 'succeeded',
        startedAt: now,
        finishedAt: now,
        processedSessions: sessions.length,
        totalSessions: sessions.length,
      },
    }
  }

  private async withSessionDatabase<T>(id: string, operation: (db: import('@openchatlab/core').DatabaseAdapter) => T) {
    validateSessionId(id)
    const session = await this.catalog.get(id)
    if (!session) throw new WebRuntimeError('SESSION_NOT_FOUND', `Session ${id} was not found`)
    return this.database.withDatabase(sessionDatabaseFilename(id), CHAT_DB_TABLES, operation)
  }
}

function normalizeImportTimestamp(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const timestamp = Number(value)
  return Number.isFinite(timestamp) ? timestamp : null
}

function normalizeSystemMember(
  member: BrowserImportParseResult['members'][number]
): BrowserImportParseResult['members'][number] {
  if (member.platformId !== SYSTEM_SENDER_ID) return member
  return { ...member, accountName: SYSTEM_MEMBER_NAME, groupNickname: SYSTEM_MEMBER_NAME }
}

function normalizeSystemMessage(
  message: BrowserImportParseResult['messages'][number]
): BrowserImportParseResult['messages'][number] {
  if (message.senderPlatformId !== SYSTEM_SENDER_ID) return message
  return {
    ...message,
    senderAccountName: SYSTEM_MEMBER_NAME,
    senderGroupNickname: SYSTEM_MEMBER_NAME,
  }
}

function mergeInferredMembers(
  parsed: BrowserImportParseResult,
  messages: BrowserImportParseResult['messages']
): BrowserImportParseResult['members'] {
  // Only ChatLab files declare members who may never speak. Other parsers derive
  // profiles (including avatars) from the unfiltered input.
  const declared = CHATLAB_FORMATS.has(parsed.formatId)
  const profiles = new Map(
    parsed.members.map((member) => [member.platformId, declared ? normalizeSystemMember(member) : member])
  )
  const memberMap = declared ? profiles : new Map<string, BrowserImportParseResult['members'][number]>()
  for (const message of messages) {
    if (memberMap.has(message.senderPlatformId)) continue
    memberMap.set(
      message.senderPlatformId,
      profiles.get(message.senderPlatformId) ?? {
        platformId: message.senderPlatformId,
        accountName: message.senderAccountName,
        groupNickname: message.senderGroupNickname,
      }
    )
  }
  return Array.from(memberMap.values())
}

function defaultSessionId(): string {
  if (typeof crypto?.randomUUID !== 'function') {
    throw new WebRuntimeError('RANDOM_UUID_UNAVAILABLE', 'crypto.randomUUID is required to create a browser session')
  }
  return crypto.randomUUID()
}
