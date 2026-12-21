/**
 * Platform-agnostic incremental importer.
 *
 * Extracted from electron/main/worker/import/incrementalImport.ts.
 * Appends new messages to an existing session, using dual-path dedup:
 * platformMessageId (preferred) + content hash (fallback).
 *
 * Callers provide DatabaseAdapter + progress callback via dependency injection.
 */

import type { DatabaseAdapter, PreparedStatement } from '@openchatlab/core'
import {
  generateSessionIndex,
  generateIncrementalSessionIndex,
  getSessionIndexStats,
  getSessionMeta,
} from '@openchatlab/core'
import {
  streamParseFile,
  detectFormat,
  getFormatFeatureById,
  type ParseProgress,
  type ParsedMessage,
  type StreamParseCallbacks,
} from '@openchatlab/parser'
import {
  applyPlatformMessageIdScope,
  createMessageDedupState,
  generateFallbackMessageKey,
  registerMessageAndCheckDuplicate,
  type DedupMessage,
  type MessageDedupState,
} from './message-deduplicator'
import {
  normalizeSystemMemberName,
  shouldPreserveFallbackMultiplicity,
  SYSTEM_MEMBER_NAME,
  type ImportProgressCallback,
} from './streaming-importer'

// ==================== Public interfaces ====================

export interface SenderPlatformIdMapping {
  sourceId: string
  targetId: string
}

export interface ImportOptions {
  preserveFallbackMultiplicity?: boolean
  metaUpdateMode?: 'patch' | 'none'
  memberUpdateMode?: 'upsert' | 'none'
  formatId?: string
  chatIndex?: number
  /** Internal scope selected by automatic matching for merger-namespaced message IDs. */
  platformMessageIdScope?: string
  /** Source-to-target sender IDs proven by automatic platform-message matching. */
  senderPlatformIdMappings?: SenderPlatformIdMapping[]
}

export interface IncrementalAnalyzeResult {
  newMessageCount: number
  duplicateCount: number
  totalInFile: number
  platform?: string
  error?: string
}

interface ErrorSample {
  index: number
  reason: string
  detail: string
}

export interface IncrementalImportResult {
  success: boolean
  newMessageCount: number
  error?: string
  batch?: {
    receivedCount: number
    writtenCount: number
    duplicateCount: number
    errorCount: number
    errorReasonCounts: Record<string, number>
    errorSample: ErrorSample[]
  }
  session?: {
    totalCount: number
    memberCount: number
    firstTimestamp: number
    lastTimestamp: number
  }
  updates?: {
    metaUpdated: boolean
    membersAdded: number
    membersUpdated: number
  }
}

export interface IncrementalImportDeps {
  /** Open existing session DB for read-only access (analyze) or read-write (import). */
  openDatabase(sessionId: string, readonly?: boolean): DatabaseAdapter
  onProgress: ImportProgressCallback
  /** Optional parser diagnostics hook (e.g. native parser fallback monitoring). */
  onParserLog?: NonNullable<StreamParseCallbacks['onLog']>
  /** Optional hook after incremental import (e.g. update overview cache). */
  postImportHook?: (db: DatabaseAdapter, sessionId: string) => void | Promise<void>
}

// ==================== Internal helpers ====================

const PLATFORM_ID_QUERY_CHUNK_SIZE = 500

interface ExistingMessageCandidate {
  type: number
  content: string | null
  reply_to_message_id: string | null
  platform_message_id: string | null
}

/** Use of the existing rows that share one fingerprint during a cross-source append. */
interface CrossSourceClaims {
  /** Stored rows still available for fingerprint matches after exact IDs take their own rows. */
  availableIds: (string | null)[]
  /** Keep the incoming fields not covered by the fingerprint, without buffering message bodies. */
  unseen: Array<Pick<ParsedMessage, 'senderAccountName' | 'senderGroupNickname'> & { platformMessageId: string }>
}

interface ExistingMessageLookup {
  db: DatabaseAdapter
  maxMessageId: number
  hasFallbackOnlyMessages: boolean
  consumedFallbackOnlyOccurrenceCounts: Map<string, number>
  crossSourceClaims: Map<string, CrossSourceClaims>
  /** Referenced source IDs and only the replies that might match a stored row. */
  pendingReplies: Map<string, ParsedMessage[]>
  bridgedPlatformMessageIds: Set<string>
  consumedFallbackOccurrenceCounts: Map<string, number>
  candidateStatement: PreparedStatement
  storedMessageStatement: PreparedStatement
  platformIdStatements: Map<number, PreparedStatement>
}

type CandidateCache = Map<string, ExistingMessageCandidate[]>

function applyMessageIdScope<T extends { platformMessageId?: string; replyToMessageId?: string }>(
  message: T,
  scope: string | undefined
): T {
  if (!scope) return message
  return {
    ...message,
    platformMessageId: applyPlatformMessageIdScope(message.platformMessageId, scope),
    replyToMessageId: applyPlatformMessageIdScope(message.replyToMessageId, scope),
  }
}

function createPlatformIdMapper(mappings: SenderPlatformIdMapping[] | undefined): (platformId: string) => string {
  const mapping = new Map(mappings?.map(({ sourceId, targetId }) => [sourceId, targetId]))
  return (platformId) => mapping.get(platformId) ?? platformId
}

function applySenderPlatformIdMapping<T extends { senderPlatformId: string }>(
  message: T,
  mapPlatformId: (platformId: string) => string
): T {
  const senderPlatformId = mapPlatformId(message.senderPlatformId)
  return senderPlatformId === message.senderPlatformId ? message : { ...message, senderPlatformId }
}

function createExistingMessageLookup(db: DatabaseAdapter): ExistingMessageLookup {
  const maxMessageId =
    (db.prepare('SELECT MAX(id) AS max_id FROM message').get() as { max_id: number | null } | undefined)?.max_id ?? 0
  const hasFallbackOnlyMessages = Boolean(
    db
      .prepare(
        `SELECT 1 FROM message
         WHERE id <= ? AND (platform_message_id IS NULL OR platform_message_id = '')
         LIMIT 1`
      )
      .get(maxMessageId)
  )

  return {
    db,
    maxMessageId,
    hasFallbackOnlyMessages,
    consumedFallbackOnlyOccurrenceCounts: new Map<string, number>(),
    crossSourceClaims: new Map<string, CrossSourceClaims>(),
    pendingReplies: new Map(),
    bridgedPlatformMessageIds: new Set<string>(),
    consumedFallbackOccurrenceCounts: new Map<string, number>(),
    candidateStatement: db.prepare(
      `SELECT msg.type, msg.content, msg.reply_to_message_id, msg.platform_message_id
       FROM member m
       JOIN message msg ON msg.sender_id = m.id
       WHERE m.platform_id = ? AND msg.ts = ? AND msg.id <= ?
       ORDER BY (msg.platform_message_id IS NULL OR msg.platform_message_id = ''), msg.id`
    ),
    storedMessageStatement: db.prepare(
      `SELECT m.platform_id AS senderPlatformId, msg.ts AS timestamp, msg.type, msg.content,
              msg.reply_to_message_id AS replyToMessageId
       FROM message msg JOIN member m ON msg.sender_id = m.id
       WHERE msg.platform_message_id = ? AND msg.id <= ?`
    ),
    platformIdStatements: new Map<number, PreparedStatement>(),
  }
}

function findExistingPlatformMessageIds(
  lookup: ExistingMessageLookup,
  platformMessageIds: Iterable<string | undefined>
): Set<string> {
  const uniqueIds = [...new Set([...platformMessageIds].filter((id): id is string => Boolean(id)))]
  const existingIds = new Set<string>()

  for (let start = 0; start < uniqueIds.length; start += PLATFORM_ID_QUERY_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(start, start + PLATFORM_ID_QUERY_CHUNK_SIZE)
    let statement = lookup.platformIdStatements.get(chunk.length)
    if (!statement) {
      const placeholders = chunk.map(() => '?').join(', ')
      statement = lookup.db.prepare(
        `SELECT platform_message_id
         FROM message
         WHERE id <= ? AND platform_message_id IN (${placeholders})`
      )
      lookup.platformIdStatements.set(chunk.length, statement)
    }
    const rows = statement.all(lookup.maxMessageId, ...chunk) as Array<{ platform_message_id: string }>
    for (const row of rows) existingIds.add(row.platform_message_id)
  }

  return existingIds
}

function getExistingCandidates(
  lookup: ExistingMessageLookup,
  message: DedupMessage,
  cache: CandidateCache
): ExistingMessageCandidate[] {
  const cacheKey = JSON.stringify([message.senderPlatformId, message.timestamp])
  const cached = cache.get(cacheKey)
  if (cached) return cached

  const rows = lookup.candidateStatement.all(
    message.senderPlatformId,
    message.timestamp,
    lookup.maxMessageId
  ) as unknown as ExistingMessageCandidate[]
  cache.set(cacheKey, rows)
  return rows
}

function candidateFallbackKey(message: DedupMessage, candidate: ExistingMessageCandidate): string {
  return generateFallbackMessageKey({
    timestamp: message.timestamp,
    senderPlatformId: message.senderPlatformId,
    type: candidate.type,
    content: candidate.content,
    replyToMessageId: candidate.reply_to_message_id ?? undefined,
  })
}

function isExistingMessageDuplicate(
  lookup: ExistingMessageLookup,
  message: DedupMessage,
  hasExactId: boolean,
  candidateCache: CandidateCache,
  preserveFallbackMultiplicity: boolean
): boolean {
  if (hasExactId || (message.platformMessageId && lookup.bridgedPlatformMessageIds.has(message.platformMessageId))) {
    return true
  }

  const fallbackKey = generateFallbackMessageKey(message)
  if (message.platformMessageId) {
    if (!lookup.hasFallbackOnlyMessages) return false
    const matchingFallbackOnlyCount = getExistingCandidates(lookup, message, candidateCache).filter(
      (candidate) => !candidate.platform_message_id && candidateFallbackKey(message, candidate) === fallbackKey
    ).length
    const consumedCount = lookup.consumedFallbackOnlyOccurrenceCounts.get(fallbackKey) ?? 0
    const matchesFallbackOnly = preserveFallbackMultiplicity
      ? consumedCount < matchingFallbackOnlyCount
      : consumedCount === 0 && matchingFallbackOnlyCount > 0
    if (matchesFallbackOnly) {
      lookup.consumedFallbackOnlyOccurrenceCounts.set(fallbackKey, consumedCount + 1)
      lookup.bridgedPlatformMessageIds.add(message.platformMessageId)
    }
    return matchesFallbackOnly
  }

  const matchingCount = getExistingCandidates(lookup, message, candidateCache).filter(
    (candidate) => candidateFallbackKey(message, candidate) === fallbackKey
  ).length
  if (!preserveFallbackMultiplicity) return matchingCount > 0

  const consumedCount = lookup.consumedFallbackOccurrenceCounts.get(fallbackKey) ?? 0
  if (consumedCount >= matchingCount) return false
  lookup.consumedFallbackOccurrenceCounts.set(fallbackKey, consumedCount + 1)
  return true
}

/**
 * Match an ID-bearing message from a different exporting account against the existing rows.
 *
 * That account numbers its platform message IDs in its own namespace, so an unseen ID does not
 * prove the message is new. Rows with the same fingerprint absorb incoming copies one for one,
 * whether a copy matches by exact ID or by fingerprint, so genuinely repeated messages survive.
 *
 * Returns the message to store, or null when an existing row absorbs the message.
 */
function claimCrossSourceRow(
  lookup: ExistingMessageLookup,
  message: ParsedMessage,
  platformMessageId: string,
  hasExactId: boolean,
  candidateCache: CandidateCache
): ParsedMessage | null {
  if (lookup.bridgedPlatformMessageIds.has(platformMessageId)) return null

  if (hasExactId) {
    // Reserve the stored row even if this export edited the message or changed its reply target.
    lookup.bridgedPlatformMessageIds.add(platformMessageId)
    if (!lookup.crossSourceClaims.size) return null
    const stored = lookup.storedMessageStatement.get(platformMessageId, lookup.maxMessageId) as
      | Omit<DedupMessage, 'platformMessageId'>
      | undefined
    if (!stored) return null
    const claims = lookup.crossSourceClaims.get(generateFallbackMessageKey(stored))
    if (!claims) return null
    const index = claims.availableIds.indexOf(platformMessageId)
    if (index < 0) return null
    claims.availableIds.splice(index, 1)
    // A late exact match can displace a copy of the original, not the edited text.
    if (claims.unseen.length <= claims.availableIds.length) return null
    return { ...stored, ...claims.unseen.pop()! }
  }

  const fallbackKey = generateFallbackMessageKey(message)
  let claims = lookup.crossSourceClaims.get(fallbackKey)
  if (!claims) {
    const availableIds = getExistingCandidates(lookup, message, candidateCache)
      .filter(
        (candidate) =>
          !candidate.platform_message_id || !lookup.bridgedPlatformMessageIds.has(candidate.platform_message_id)
      )
      .filter((candidate) => candidateFallbackKey(message, candidate) === fallbackKey)
      .map((candidate) => candidate.platform_message_id)
    if (!availableIds.length) return message
    claims = { availableIds, unseen: [] }
    lookup.crossSourceClaims.set(fallbackKey, claims)
  }

  if (claims.unseen.length === claims.availableIds.length) return message
  claims.unseen.push({
    platformMessageId,
    senderAccountName: message.senderAccountName,
    senderGroupNickname: message.senderGroupNickname,
  })
  lookup.bridgedPlatformMessageIds.add(platformMessageId)
  return null
}

function finishCrossSourceReplies(
  lookup: ExistingMessageLookup,
  incomingState: MessageDedupState,
  onResolved: (message: ParsedMessage | null) => void,
  writeDb?: DatabaseAdapter
): void {
  const { pendingReplies } = lookup
  if (!pendingReplies.size) return

  const pendingIds = new Set<string>()
  for (const replies of pendingReplies.values()) {
    for (const reply of replies) {
      if (reply.platformMessageId) pendingIds.add(reply.platformMessageId)
    }
  }
  // Exact IDs were reserved before any reply was deferred.
  const noIds = new Set<string>()
  const update = writeDb?.prepare('UPDATE message SET reply_to_message_id = ? WHERE reply_to_message_id = ? AND id > ?')

  // Settle parents before their replies. A late exact ID can reclaim a row until
  // all siblings have been matched, even when the file lists a reply first.
  let ready = [...pendingReplies.keys()].filter((id) => !pendingIds.has(id))
  while (pendingReplies.size) {
    const targets = new Map<string, string>()
    for (const { availableIds, unseen } of lookup.crossSourceClaims.values()) {
      for (const [index, { platformMessageId: sourceId }] of unseen.entries()) {
        const storedId = availableIds[index]
        if (!storedId || !pendingReplies.has(sourceId)) continue
        targets.set(sourceId, storedId)
        update?.run(storedId, sourceId, lookup.maxMessageId)
      }
    }
    lookup.crossSourceClaims.clear()

    // Malformed cyclic references have no root. Keep their original targets.
    if (!ready.length) ready = [...pendingReplies.keys()]
    const next = new Set<string>()
    for (const id of ready) {
      const replies = pendingReplies.get(id)!
      pendingReplies.delete(id)
      const replyToMessageId = targets.get(id) ?? id
      for (const reply of replies) {
        const message = { ...reply, replyToMessageId }
        resolveNewMessage(lookup, incomingState, message, noIds, new Map(), 'resolved-reply', onResolved)
        if (reply.platformMessageId && pendingReplies.has(reply.platformMessageId)) next.add(reply.platformMessageId)
      }
    }
    ready = [...next]
  }
}

function deferCrossSourceReply(lookup: ExistingMessageLookup, message: ParsedMessage, cache: CandidateCache): boolean {
  const target = message.replyToMessageId
  if (!target) return false
  const replies = lookup.pendingReplies.get(target) ?? []
  lookup.pendingReplies.set(target, replies)
  // Even an ID-bearing reply can have a different ID in the other owner's export.
  const mayMatch = getExistingCandidates(lookup, message, cache).some(
    (row) => row.reply_to_message_id && row.type === message.type && (row.content || null) === (message.content || null)
  )
  if (!mayMatch) return false
  replies.push(message)
  return true
}

/** Report the message to store, or null for a duplicate, once its match is known. */
function resolveNewMessage(
  lookup: ExistingMessageLookup,
  incomingState: MessageDedupState,
  message: ParsedMessage,
  existingBatchPlatformIds: Set<string>,
  candidateCache: CandidateCache,
  mode: 'standard' | 'cross-source' | 'resolved-reply',
  onResolved: (message: ParsedMessage | null) => void
): void {
  const hasExactId = !!message.platformMessageId && existingBatchPlatformIds.has(message.platformMessageId)
  if (mode === 'cross-source' && !hasExactId && deferCrossSourceReply(lookup, message, candidateCache)) return
  let newMessage = message
  if (mode !== 'standard' && message.platformMessageId) {
    const claimed = claimCrossSourceRow(lookup, message, message.platformMessageId, hasExactId, candidateCache)
    if (!claimed) return onResolved(null)
    newMessage = claimed
  } else if (
    isExistingMessageDuplicate(lookup, message, hasExactId, candidateCache, incomingState.preserveFallbackMultiplicity)
  ) {
    return onResolved(null)
  }
  onResolved(registerMessageAndCheckDuplicate(newMessage, incomingState) ? null : newMessage)
}

/**
 * True when the file comes from a different exporting account than the target session.
 * Each account numbers its own platform message IDs, so cross-source appends must dedupe by
 * content fingerprint instead of trusting ID equality.
 */
function isCrossSourceOwner(
  fileOwnerId: string | null | undefined,
  sessionOwnerId: string | null | undefined,
  mapPlatformId: (platformId: string) => string
): boolean {
  const mappedFileOwnerId = fileOwnerId ? mapPlatformId(fileOwnerId) : null
  return Boolean(mappedFileOwnerId && sessionOwnerId && mappedFileOwnerId !== sessionOwnerId)
}

export function normalizeImportTimestamp(timestamp: unknown): number | null {
  const value = typeof timestamp === 'string' && timestamp.trim() !== '' ? Number(timestamp) : timestamp
  return typeof value === 'number' && value > 0 && Number.isFinite(value) ? value : null
}

// ==================== Analyze (dry-run) ====================

export async function analyzeIncrementalImport(
  sessionId: string,
  filePath: string,
  deps: IncrementalImportDeps,
  options?: ImportOptions
): Promise<IncrementalAnalyzeResult> {
  const formatFeature = options?.formatId ? getFormatFeatureById(options.formatId) : detectFormat(filePath)
  if (!formatFeature) {
    return { error: 'error.unrecognized_format', newMessageCount: 0, duplicateCount: 0, totalInFile: 0 }
  }

  let db: DatabaseAdapter
  try {
    db = deps.openDatabase(sessionId, true)
  } catch {
    return { error: 'error.session_not_found', newMessageCount: 0, duplicateCount: 0, totalInFile: 0 }
  }

  let totalInFile = 0
  let newMessageCount = 0
  let duplicateCount = 0
  let platform = formatFeature.platform
  const mapPlatformId = createPlatformIdMapper(options?.senderPlatformIdMappings)
  const preserveFallbackMultiplicity = shouldPreserveFallbackMultiplicity(
    formatFeature.id,
    options?.preserveFallbackMultiplicity
  )

  try {
    const existingLookup = createExistingMessageLookup(db)
    const sessionOwnerId = getSessionMeta(db)?.ownerId
    const incomingState = createMessageDedupState([], [], [], { preserveFallbackMultiplicity })
    let crossSourceAppend = false
    function countMessage(message: ParsedMessage | null) {
      if (message) newMessageCount++
      else duplicateCount++
    }

    await streamParseFile(
      filePath,
      {
        formatOptions: options?.chatIndex === undefined ? undefined : { chatIndex: options.chatIndex },
        onMeta: (meta) => {
          platform = meta.platform
          crossSourceAppend = isCrossSourceOwner(meta.ownerId, sessionOwnerId, mapPlatformId)
        },
        onMembers: () => {},
        onProgress: (progress: ParseProgress) => {
          deps.onProgress(progress)
        },
        onLog: deps.onParserLog,
        onMessageBatch: (batch) => {
          const scopedBatch = batch.map((message) =>
            applyMessageIdScope(applySenderPlatformIdMapping(message, mapPlatformId), options?.platformMessageIdScope)
          )
          const existingBatchPlatformIds = findExistingPlatformMessageIds(
            existingLookup,
            scopedBatch.map((message) => message.platformMessageId)
          )
          const candidateCache: CandidateCache = new Map()

          for (const msg of scopedBatch) {
            totalInFile++
            const timestamp = normalizeImportTimestamp(msg.timestamp)
            if (timestamp === null) continue

            resolveNewMessage(
              existingLookup,
              incomingState,
              { ...msg, timestamp },
              existingBatchPlatformIds,
              candidateCache,
              crossSourceAppend ? 'cross-source' : 'standard',
              countMessage
            )
          }
        },
      },
      options?.formatId
    )
    finishCrossSourceReplies(existingLookup, incomingState, countMessage)
  } finally {
    db.close()
  }

  return { newMessageCount, duplicateCount, totalInFile, platform }
}

// ==================== Execute incremental import ====================

export async function incrementalImport(
  sessionId: string,
  filePath: string,
  deps: IncrementalImportDeps,
  options?: ImportOptions
): Promise<IncrementalImportResult> {
  const formatFeature = options?.formatId ? getFormatFeatureById(options.formatId) : detectFormat(filePath)
  if (!formatFeature) {
    return { success: false, newMessageCount: 0, error: 'error.unrecognized_format' }
  }

  let db: DatabaseAdapter
  try {
    db = deps.openDatabase(sessionId, false)
  } catch {
    return { success: false, newMessageCount: 0, error: 'error.session_not_found' }
  }

  const metaUpdateMode = options?.metaUpdateMode ?? 'patch'
  const memberUpdateMode = options?.memberUpdateMode ?? 'upsert'
  const mapPlatformId = createPlatformIdMapper(options?.senderPlatformIdMappings)
  const preserveFallbackMultiplicity = shouldPreserveFallbackMultiplicity(
    formatFeature.id,
    options?.preserveFallbackMultiplicity
  )

  try {
    const existingLookup = createExistingMessageLookup(db)
    const sessionMeta = getSessionMeta(db)
    const incomingState = createMessageDedupState([], [], [], { preserveFallbackMultiplicity })
    let crossSourceAppend = false

    const memberIdMap = new Map<string, number>()
    const existingMembers = db.prepare('SELECT id, platform_id FROM member').all() as Array<{
      id: number
      platform_id: string
    }>
    for (const m of existingMembers) {
      memberIdMap.set(m.platform_id, m.id)
    }

    const upsertMember = db.prepare(`
      INSERT INTO member (platform_id, account_name, group_nickname, aliases, avatar, roles)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(platform_id) DO UPDATE SET
        account_name = COALESCE(NULLIF(excluded.account_name, ''), account_name),
        group_nickname = COALESCE(NULLIF(excluded.group_nickname, ''), group_nickname),
        aliases = CASE WHEN excluded.aliases != '[]' THEN excluded.aliases ELSE aliases END,
        avatar = COALESCE(NULLIF(excluded.avatar, ''), avatar),
        roles = CASE WHEN excluded.roles != '[]' THEN excluded.roles ELSE roles END
    `)

    const insertMemberMinimal = db.prepare(`
      INSERT OR IGNORE INTO member (platform_id, account_name, group_nickname, avatar)
      VALUES (?, ?, ?, ?)
    `)

    const getMemberId = db.prepare('SELECT id FROM member WHERE platform_id = ?')

    const insertMessage = db.prepare(`
      INSERT INTO message (sender_id, sender_account_name, sender_group_nickname, ts, type, content, reply_to_message_id, platform_message_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)

    const updateMeta = db.prepare(`
      UPDATE meta SET
        name = COALESCE(NULLIF(?, ''), name),
        group_id = COALESCE(NULLIF(?, ''), group_id),
        group_avatar = COALESCE(NULLIF(?, ''), group_avatar),
        owner_id = COALESCE(NULLIF(?, ''), owner_id),
        imported_at = ?
    `)

    const preWriteMaxTs =
      (db.prepare('SELECT MAX(ts) as max_ts FROM message').get() as { max_ts: number | null })?.max_ts ?? 0

    db.exec('BEGIN TRANSACTION')

    let newMessageCount = 0
    let duplicateCount = 0
    let processedCount = 0
    let minWrittenTs = Infinity
    let metaUpdated = false
    let membersAdded = 0
    let membersUpdated = 0
    let errorCount = 0
    const errorReasonCounts: Record<string, number> = {}
    const errorSamples: ErrorSample[] = []
    const MAX_ERROR_SAMPLES = 5
    const BATCH_SIZE = 5000

    function trackError(index: number, reason: string, detail: string) {
      errorCount++
      errorReasonCounts[reason] = (errorReasonCounts[reason] || 0) + 1
      if (errorSamples.length < MAX_ERROR_SAMPLES) {
        errorSamples.push({ index, reason, detail })
      }
    }

    const writeMessage = (msg: ParsedMessage | null) => {
      if (!msg) {
        duplicateCount++
        return
      }

      const senderAccountName = normalizeSystemMemberName(formatFeature.id, msg.senderPlatformId, msg.senderAccountName)
      const senderGroupNickname = normalizeSystemMemberName(
        formatFeature.id,
        msg.senderPlatformId,
        msg.senderGroupNickname
      )
      let memberId = memberIdMap.get(msg.senderPlatformId)
      if (!memberId) {
        insertMemberMinimal.run(msg.senderPlatformId, senderAccountName || null, senderGroupNickname || null, null)
        const row = getMemberId.get(msg.senderPlatformId) as { id: number } | undefined
        if (row) {
          memberId = row.id
          memberIdMap.set(msg.senderPlatformId, memberId)
          membersAdded++
        }
      }
      if (!memberId) return

      insertMessage.run(
        memberId,
        senderAccountName || null,
        senderGroupNickname || null,
        msg.timestamp,
        msg.type,
        msg.content || null,
        msg.replyToMessageId || null,
        msg.platformMessageId || null
      )

      if (msg.timestamp < minWrittenTs) minWrittenTs = msg.timestamp
      newMessageCount++
    }

    await streamParseFile(
      filePath,
      {
        formatOptions: options?.chatIndex === undefined ? undefined : { chatIndex: options.chatIndex },
        onMeta: (meta) => {
          crossSourceAppend = isCrossSourceOwner(meta.ownerId, sessionMeta?.ownerId, mapPlatformId)
          if (metaUpdateMode === 'none') return
          updateMeta.run(
            // The other participant's private chat is named after the local owner.
            crossSourceAppend && sessionMeta?.type === 'private' ? '' : meta.name || '',
            meta.groupId || '',
            meta.groupAvatar || '',
            // owner_id records who "I" am in this session; another account's export must not flip it.
            crossSourceAppend || !meta.ownerId ? '' : mapPlatformId(meta.ownerId),
            Math.floor(Date.now() / 1000)
          )
          metaUpdated = true
        },
        onMembers: (members) => {
          if (memberUpdateMode === 'none') return
          for (const m of members) {
            const platformId = mapPlatformId(m.platformId)
            const existed = memberIdMap.has(platformId)
            const accountName = normalizeSystemMemberName(formatFeature.id, platformId, m.accountName)
            const groupNickname = normalizeSystemMemberName(formatFeature.id, platformId, m.groupNickname)
            upsertMember.run(
              platformId,
              accountName || null,
              groupNickname || null,
              m.aliases ? JSON.stringify(m.aliases) : '[]',
              m.avatar || null,
              m.roles ? JSON.stringify(m.roles) : '[]'
            )
            if (!existed) {
              const row = getMemberId.get(platformId) as { id: number } | undefined
              if (row) memberIdMap.set(platformId, row.id)
              membersAdded++
            } else {
              membersUpdated++
            }
          }
        },
        onProgress: (progress: ParseProgress) => {
          deps.onProgress(progress)
        },
        onLog: deps.onParserLog,
        onMessageBatch: (batch) => {
          const scopedBatch = batch.map((message) =>
            applyMessageIdScope(applySenderPlatformIdMapping(message, mapPlatformId), options?.platformMessageIdScope)
          )
          const existingBatchPlatformIds = findExistingPlatformMessageIds(
            existingLookup,
            scopedBatch.map((message) => message.platformMessageId)
          )
          const candidateCache: CandidateCache = new Map()

          for (const msg of scopedBatch) {
            processedCount++

            if (!msg.senderPlatformId) {
              trackError(processedCount, 'MISSING_SENDER', 'sender field is empty')
              continue
            }
            if (msg.timestamp === undefined || msg.timestamp === null) {
              trackError(processedCount, 'MISSING_TIMESTAMP', 'timestamp field is missing')
              continue
            }
            const timestamp = normalizeImportTimestamp(msg.timestamp)
            if (timestamp === null) {
              trackError(processedCount, 'INVALID_TIMESTAMP', `timestamp value: ${msg.timestamp}`)
              continue
            }

            resolveNewMessage(
              existingLookup,
              incomingState,
              { ...msg, timestamp },
              existingBatchPlatformIds,
              candidateCache,
              crossSourceAppend ? 'cross-source' : 'standard',
              writeMessage
            )
          }

          if (processedCount % BATCH_SIZE === 0) {
            deps.onProgress({
              stage: 'saving',
              bytesRead: 0,
              totalBytes: 0,
              messagesProcessed: processedCount,
              percentage: 50,
              message: `Processed ${processedCount}, added ${newMessageCount}`,
            })
          }
        },
      },
      options?.formatId
    )

    finishCrossSourceReplies(existingLookup, incomingState, writeMessage, db)
    db.exec('COMMIT')

    if (!metaUpdated) {
      db.prepare('UPDATE meta SET imported_at = ?').run(Math.floor(Date.now() / 1000))
    }

    // Incremental session index (segment / message_context tables).
    // Use full rebuild for backfill batches: generateIncrementalSessionIndex
    // compares the first new message with the latest existing segment, so an
    // older backfilled message would be incorrectly attached to the newest segment.
    if (newMessageCount > 0) {
      try {
        const sessionGapThreshold = getSessionIndexStats(db).gapThreshold
        if (minWrittenTs < preWriteMaxTs) {
          generateSessionIndex(db, sessionGapThreshold)
        } else {
          generateIncrementalSessionIndex(db, sessionGapThreshold)
        }
      } catch {
        /* non-fatal */
      }
    }

    const sessionStats = db
      .prepare(
        `SELECT
           COUNT(*) as totalCount,
           MIN(ts) as firstTimestamp,
           MAX(ts) as lastTimestamp
         FROM message`
      )
      .get() as { totalCount: number; firstTimestamp: number; lastTimestamp: number }
    const memberCountRow = db
      .prepare(`SELECT COUNT(*) as count FROM member WHERE COALESCE(account_name, '') != ?`)
      .get(SYSTEM_MEMBER_NAME) as { count: number }

    // Post-import hook (e.g. overview cache)
    try {
      await deps.postImportHook?.(db, sessionId)
    } catch {
      /* non-fatal */
    }

    db.close()

    deps.onProgress({
      stage: 'done',
      bytesRead: 0,
      totalBytes: 0,
      messagesProcessed: processedCount,
      percentage: 100,
      message: `Import complete, added ${newMessageCount} messages`,
    })

    return {
      success: true,
      newMessageCount,
      batch: {
        receivedCount: processedCount,
        writtenCount: newMessageCount,
        duplicateCount,
        errorCount,
        errorReasonCounts,
        errorSample: errorSamples,
      },
      session: {
        totalCount: sessionStats.totalCount,
        memberCount: memberCountRow.count,
        firstTimestamp: sessionStats.firstTimestamp,
        lastTimestamp: sessionStats.lastTimestamp,
      },
      updates: {
        metaUpdated,
        membersAdded,
        membersUpdated,
      },
    }
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* ignore */
    }
    db.close()

    console.error('[IncrementalImport] Error:', error)
    return { success: false, newMessageCount: 0, error: String(error) }
  }
}
