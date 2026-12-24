const RESTARTABLE_READ_ONLY_REQUEST_TYPES = new Set([
  'pluginQuery',
  'executeRawSQL',
  'getSchema',
  'getAvailableYears',
  'getHourlyActivity',
  'getDailyActivity',
  'getWeekdayActivity',
  'getMonthlyActivity',
  'getYearlyActivity',
  'getMessageLengthDistribution',
  'getMessageTypeDistribution',
  'getTimeRange',
  'getMemberNameHistory',
  'getCatchphraseAnalysis',
  'getLanguagePreferenceAnalysis',
  'getMentionAnalysis',
  'getGroupRelationshipGalaxy',
  'getLaughAnalysis',
  'getClusterGraph',
  'getRelationshipStats',
  'getAllSessions',
  'getSession',
  'getChatOverview',
  'hasSessionIndex',
  'getSessionStats',
  'getAllIndexStats',
  'getSessions',
  'getSessionsByTimeRange',
  'getRecentChatSessions',
  'getSegmentMessages',
  'getSegmentSummaries',
  'analyzePushImport',
])

// These handlers can add missing columns in legacy member tables before running their queries.
const LEGACY_MEMBER_QUERIES = new Set([
  'getMemberActivity',
  'getMembers',
  'getMembersPaginated',
  'searchMessages',
  'deepSearchMessages',
  'getMessageContext',
  'getSearchMessageContext',
  'getRecentMessages',
  'getAllRecentMessages',
  'getMessagesBefore',
  'getMessagesAfter',
  'getConversationBetween',
])

const WRITES = new Set([
  'exportFilterResultToFile',
  'updateMemberAliases',
  'mergeMembers',
  'deleteMember',
  'generateSessions',
  'generateIncrementalSessions',
  'clearSessions',
  'updateSessionGapThreshold',
])

export function mayMigrateMemberColumns(type: string): boolean {
  return LEGACY_MEMBER_QUERIES.has(type)
}

const IMPORT_WRITES = new Set(['streamImport', 'autoImport', 'autoImportBatch', 'incrementalImport', 'pushImport'])

export function isImportWriteRequest(type: string): boolean {
  return IMPORT_WRITES.has(type)
}

export function isRestartableReadOnlyRequestType(type: string): boolean {
  return RESTARTABLE_READ_ONLY_REQUEST_TYPES.has(type)
}

// A caller timeout cannot stop a writer. The host releases the directory lock only on a terminal result.
export function getWorkerRequestTimeoutMs(type: string): number | null {
  if (isImportWriteRequest(type) || WRITES.has(type)) return null
  if (type === 'streamParseFileInfo') return 600_000
  return 60_000
}
