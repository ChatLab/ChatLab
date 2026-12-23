import { generateMessageKey } from './dedup'

const SCOPED_PLATFORM_MESSAGE_ID_PATTERN = /^(__chatlab_message_scope__\d+__)(.*)$/

export interface MessageDedupState {
  platformMessageIds: Set<string>
  /** Fallback keys for every accepted message, regardless of platform ID. */
  fallbackKeys: Set<string>
  /** Unmatched fallback keys whose accepted message did not have a stable platform ID. */
  fallbackOnlyKeys: Set<string>
  preserveFallbackMultiplicity: boolean
  /** Positive = unmatched ID-less occurrences; negative = unmatched stable-ID occurrences. */
  fallbackMultiplicityBalances: Map<string, number>
}

export interface MessageDedupOptions {
  /** Preserve repeated ID-less messages that share a fallback fingerprint. */
  preserveFallbackMultiplicity?: boolean
}

export interface DedupMessage {
  platformMessageId?: string
  timestamp: number
  senderPlatformId: string
  type: number
  content: string | null
  replyToMessageId?: string
}

export interface ParsedPlatformMessageId {
  rawId: string
  scope?: string
}

export function parsePlatformMessageId(id: string): ParsedPlatformMessageId {
  const scoped = SCOPED_PLATFORM_MESSAGE_ID_PATTERN.exec(id)
  if (!scoped) return { rawId: id }

  try {
    return { rawId: decodeURIComponent(scoped[2]), scope: scoped[1] }
  } catch {
    return { rawId: id }
  }
}

export function applyPlatformMessageIdScope(id: string | undefined, scope: string | undefined): string | undefined {
  if (!id || !scope) return id
  return `${scope}${encodeURIComponent(parsePlatformMessageId(id).rawId)}`
}

/** Only use for file parsers that already accept structured content. Strict formats validate before deduplication. */
export function normalizeImportContent(content: unknown): string | null {
  if (content == null) return null
  return typeof content === 'string' ? content : JSON.stringify(content)
}

export function generateFallbackMessageKey(message: Omit<DedupMessage, 'platformMessageId'>): string {
  const contentKey = generateMessageKey(message.timestamp, message.senderPlatformId, message.content)
  return JSON.stringify([contentKey, message.type, message.replyToMessageId || null])
}

export function createMessageDedupState(
  platformMessageIds: Iterable<string> = [],
  fallbackKeys: Iterable<string> = [],
  fallbackOnlyKeys: Iterable<string> = [],
  options: MessageDedupOptions = {}
): MessageDedupState {
  const fallbackKeySet = new Set(fallbackKeys)
  const fallbackOnlyKeySet = new Set(fallbackOnlyKeys)
  const fallbackMultiplicityBalances = new Map<string, number>()
  if (options.preserveFallbackMultiplicity) {
    for (const key of fallbackKeySet) fallbackMultiplicityBalances.set(key, -1)
    for (const key of fallbackOnlyKeySet) fallbackMultiplicityBalances.set(key, 1)
  }
  return {
    platformMessageIds: new Set(platformMessageIds),
    fallbackKeys: fallbackKeySet,
    fallbackOnlyKeys: fallbackOnlyKeySet,
    preserveFallbackMultiplicity: options.preserveFallbackMultiplicity ?? false,
    fallbackMultiplicityBalances,
  }
}

function setFallbackMultiplicityBalance(state: MessageDedupState, key: string, balance: number): void {
  if (balance === 0) state.fallbackMultiplicityBalances.delete(key)
  else state.fallbackMultiplicityBalances.set(key, balance)
}

export function hasUnmatchedFallbackOnlyMessage(state: MessageDedupState, fallbackKey: string): boolean {
  return state.preserveFallbackMultiplicity
    ? (state.fallbackMultiplicityBalances.get(fallbackKey) ?? 0) > 0
    : state.fallbackOnlyKeys.has(fallbackKey)
}

/**
 * Canonical import dedup rule shared by file imports and JSON Push: prefer stable platform
 * message IDs and fall back to timestamp + sender platform ID + type + normalized content + reply target.
 */
export function registerMessageAndCheckDuplicate(message: DedupMessage, state: MessageDedupState): boolean {
  const key = generateFallbackMessageKey(message)

  if (message.platformMessageId) {
    if (state.platformMessageIds.has(message.platformMessageId)) return true
    state.platformMessageIds.add(message.platformMessageId)

    if (state.preserveFallbackMultiplicity) {
      const balance = state.fallbackMultiplicityBalances.get(key) ?? 0
      if (balance > 0) {
        setFallbackMultiplicityBalance(state, key, balance - 1)
        return true
      }
      setFallbackMultiplicityBalance(state, key, balance - 1)
      return false
    }

    // Only bridge ID-bearing messages to fallback-only copies. Comparing this
    // key against other ID-bearing messages would incorrectly merge distinct
    // platform messages that happen to have identical content and timestamps.
    if (state.fallbackOnlyKeys.delete(key)) return true
    state.fallbackKeys.add(key)
    return false
  }

  if (state.preserveFallbackMultiplicity) {
    const balance = state.fallbackMultiplicityBalances.get(key) ?? 0
    if (balance < 0) {
      setFallbackMultiplicityBalance(state, key, balance + 1)
      return true
    }
    setFallbackMultiplicityBalance(state, key, balance + 1)
    return false
  }

  if (state.fallbackKeys.has(key)) return true
  state.fallbackKeys.add(key)
  state.fallbackOnlyKeys.add(key)
  return false
}

/** Rows with the same sender and timestamp, read from the snapshot before this import. */
export interface ExistingMessageCandidate {
  type: number
  content: string | null
  replyToMessageId: string | null
  platformMessageId: string | null
}

export interface ExistingMessageDedupState {
  bridgedPlatformMessageIds: Set<string>
  consumedFallbackOnlyOccurrenceCounts: Map<string, number>
  consumedFallbackOccurrenceCounts: Map<string, number>
}

export function generateCandidateFallbackKey(message: DedupMessage, candidate: ExistingMessageCandidate): string {
  return generateFallbackMessageKey({
    timestamp: message.timestamp,
    senderPlatformId: message.senderPlatformId,
    type: candidate.type,
    content: candidate.content,
    replyToMessageId: candidate.replyToMessageId ?? undefined,
  })
}

/** Consume a historical match once when the source preserves occurrence counts.
 * The caller scopes the candidate rows to this message's sender and timestamp.
 */
export function consumeExistingMessageMatch(
  message: DedupMessage,
  state: ExistingMessageDedupState,
  hasMatchingId: boolean,
  candidates: readonly ExistingMessageCandidate[],
  preserveFallbackMultiplicity: boolean
): boolean {
  if (hasMatchingId) return true
  if (!candidates.length) return false

  const key = generateFallbackMessageKey(message)
  const id = message.platformMessageId
  let matchingCount = 0
  for (const candidate of candidates) {
    // A new stable ID can only be matched to a row that has no stable ID.
    if (id && candidate.platformMessageId) continue
    if (generateCandidateFallbackKey(message, candidate) === key) matchingCount++
  }
  if (!id && !preserveFallbackMultiplicity) return matchingCount > 0

  const consumed = id ? state.consumedFallbackOnlyOccurrenceCounts : state.consumedFallbackOccurrenceCounts
  const count = consumed.get(key) ?? 0
  const available = preserveFallbackMultiplicity ? matchingCount : Math.min(matchingCount, 1)
  if (count >= available) return false

  consumed.set(key, count + 1)
  if (id) state.bridgedPlatformMessageIds.add(id)
  return true
}
