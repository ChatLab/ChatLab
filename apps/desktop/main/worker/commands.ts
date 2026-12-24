import type { ParseProgress } from '@openchatlab/parser'
import type { AutoImportBatchItemResult, PushImportPayload } from '@openchatlab/node-runtime'
import type { TimeFilter } from './core'
import type * as queries from './query'
import type * as imports from './import'

type Session = { sessionId: string }
type Filtered = Session & { filter?: TimeFilter }
type Search = Filtered & { keywords: string[]; limit?: number; offset?: number; senderId?: number }
type FileInput = { filePath: string; formatOptions?: Record<string, unknown>; sessionGapThreshold?: number }

export interface BatchProgress extends ParseProgress {
  batchIndex: number
  batchEvent: 'start' | 'progress' | 'complete'
  batchResult?: AutoImportBatchItemResult
}

export interface Inputs {
  getMemberActivity: Filtered
  getHourlyActivity: Filtered
  getDailyActivity: Filtered
  getMonthlyActivity: Filtered
  getWeekdayActivity: Filtered
  getMessageTypeDistribution: Filtered
  getTimeRange: Session
  getMemberNameHistory: Session & { memberId: number }
  getAllSessions: Record<string, never>
  getSession: Session
  getChatOverview: Session & { topN?: number }
  getMembers: Session
  searchMessages: Search
  deepSearchMessages: Search
  getMessageContext: Session & { messageIds: number | number[]; contextSize?: number }
  getSearchMessageContext: Session & { messageIds: number[]; contextBefore?: number; contextAfter?: number }
  getRecentMessages: Filtered & { limit?: number }
  getConversationBetween: Filtered & { memberId1: number; memberId2: number; limit?: number }
  executeRawSQL: Session & { sql: string; maxRows?: number }
  pluginQuery: Session & { sql: string; params: unknown[] | Record<string, unknown> }
  getSchema: Session
  getSegmentMessages: Session & { segmentId: number; limit?: number }
  getSegmentSummaries: Session & { options: { limit?: number; timeFilter?: { startTs: number; endTs: number } } }
  exportFilterResultToFile: Parameters<typeof queries.exportFilterResultToFile>[0]
  streamImport: FileInput & { externalSessionId?: string }
  autoImport: FileInput & { explicitSessionId?: string }
  autoImportBatch: {
    batchId: string
    items: imports.WorkerAutoImportBatchItem[]
    concurrency: number
    sessionGapThreshold?: number
  }
  incrementalImport: Session & { filePath: string; options?: imports.ImportOptions }
  pushImport: Session & { payload: PushImportPayload }
  analyzePushImport: Session & { payload: PushImportPayload }
  analyzeIncrementalImport: Session & { filePath: string }
  analyzeNewImport: { filePath: string }
  closeDatabase: Session
  closeAll: Record<string, never>
  cancelAutoImportBatch: { batchId: string }
}

type Operations = typeof queries &
  typeof imports & {
    pluginQuery: typeof queries.executePluginQuery
    getSegmentSummaries: typeof queries.getSegmentSummariesInWorker
    closeDatabase: () => boolean
    closeAll: () => boolean
    cancelAutoImportBatch: () => boolean
  }
export type Command = keyof Inputs
export type Result<K extends Command> = Awaited<ReturnType<Operations[K]>>
export type Progress<K extends Command> = K extends 'autoImportBatch'
  ? BatchProgress
  : K extends 'streamImport' | 'autoImport' | 'incrementalImport' | 'analyzeNewImport' | 'analyzeIncrementalImport'
    ? ParseProgress
    : never
export type Handlers = { [K in Command]: (input: Inputs[K], id: string) => Result<K> | Promise<Result<K>> }
export type WorkerMessage<K extends Command> = { id: string; type: K; payload: Inputs[K] }
