export { generateMessageKey } from './dedup'
export {
  applyPlatformMessageIdScope,
  generateCandidateFallbackKey,
  createMessageDedupState,
  generateFallbackMessageKey,
  hasUnmatchedFallbackOnlyMessage,
  consumeExistingMessageMatch,
  normalizeImportContent,
  parsePlatformMessageId,
  registerMessageAndCheckDuplicate,
} from './message-deduplicator'
export type {
  DedupMessage,
  ExistingMessageCandidate,
  ExistingMessageDedupState,
  MessageDedupOptions,
  MessageDedupState,
  ParsedPlatformMessageId,
} from './message-deduplicator'
export { buildMemberIdMap, writeParseResultToDb } from './writers'
export type { ImportMeta, WriteParseResultStats } from './writers'
