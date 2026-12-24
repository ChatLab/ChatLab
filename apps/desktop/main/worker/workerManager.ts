import type { TimeFilter } from './core'
import { sendToWorker, trackWork, closeDatabase } from './workerClient'
export {
  initWorker,
  closeWorkerAsync,
  prepareWorkerSessionDelete,
  closeDatabase,
  cancelAutoImportBatch,
  getDbDirectory,
} from './workerClient'
import { app } from 'electron'
import type { ParseProgress } from '@openchatlab/parser'
import type { AutoImportResult, StreamImportResult } from './import'

import { resolveDesktopNativeBinding } from '../runtime/native-sqlite'
import { assertDesktopDataDirCompatible, createDesktopRuntimeIdentity, getDesktopAppVersion } from '../runtime/compat'
import { getPathProvider } from '../paths/provider'
import {
  DatabaseManager,
  IMPORT_IN_PROGRESS_ERROR_KEY,
  runImportWrite,
  raiseChatDbCompatibilityGate,
  resolveDefaultBatchConcurrency,
} from '@openchatlab/node-runtime'
import type {
  AutoImportBatchItemResult,
  ImportWriteHost,
  IncrementalImportResult,
  ImportOptions,
  PushImportAnalysisOutcome,
  PushImportOutcome,
  PushImportPayload,
} from '@openchatlab/node-runtime'
function assertDataDirCompatibleNow(): void {
  assertDesktopDataDirCompatible(getPathProvider(), getDesktopAppVersion(app.getVersion()))
}

// ==================== 插件系统 API ====================

/**
 * 插件参数化只读 SQL 查询
 * 超时设为 120s，因为多个 pluginQuery 可能在 Worker 队列中排队等待
 */
export async function pluginQuery<T = Record<string, any>>(
  sessionId: string,
  sql: string,
  params: any[] | Record<string, any> = []
): Promise<T[]> {
  return sendToWorker('pluginQuery', { sessionId, sql, params }, { timeoutMs: 120000 }) as Promise<T[]>
}

// ==================== 导出的异步 API ====================

export async function getMemberActivity(sessionId: string, filter?: TimeFilter): Promise<any[]> {
  return sendToWorker('getMemberActivity', { sessionId, filter })
}

export async function getHourlyActivity(sessionId: string, filter?: TimeFilter): Promise<any[]> {
  return sendToWorker('getHourlyActivity', { sessionId, filter })
}

export async function getDailyActivity(sessionId: string, filter?: TimeFilter): Promise<any[]> {
  return sendToWorker('getDailyActivity', { sessionId, filter })
}

export async function getWeekdayActivity(sessionId: string, filter?: TimeFilter): Promise<any[]> {
  return sendToWorker('getWeekdayActivity', { sessionId, filter })
}

export async function getMonthlyActivity(sessionId: string, filter?: TimeFilter): Promise<any[]> {
  return sendToWorker('getMonthlyActivity', { sessionId, filter })
}

export async function getMessageTypeDistribution(sessionId: string, filter?: TimeFilter): Promise<any[]> {
  return sendToWorker('getMessageTypeDistribution', { sessionId, filter })
}

export async function getTimeRange(sessionId: string): Promise<{ start: number; end: number } | null> {
  return sendToWorker('getTimeRange', { sessionId })
}

export async function getMemberNameHistory(sessionId: string, memberId: number): Promise<any[]> {
  return sendToWorker('getMemberNameHistory', { sessionId, memberId })
}

export async function getAllSessions(): Promise<any[]> {
  return sendToWorker('getAllSessions', {})
}

export async function getSession(sessionId: string): Promise<any | null> {
  return sendToWorker('getSession', { sessionId })
}

export async function getChatOverview(
  sessionId: string,
  topN?: number
): Promise<{
  name: string
  platform: string
  type: string
  totalMessages: number
  totalMembers: number
  firstMessageTs: number | null
  lastMessageTs: number | null
  topMembers: Array<{ id: number; name: string; count: number }>
  summaryCount: number
} | null> {
  return sendToWorker('getChatOverview', { sessionId, topN })
}

export interface MemberWithStats {
  id: number
  platformId: string
  accountName: string | null
  groupNickname: string | null
  aliases: string[]
  messageCount: number
  lastMessageTs: number | null
  avatar?: string | null
}

/**
 * 获取所有成员列表（含消息数和别名）
 */
export async function getMembers(sessionId: string): Promise<MemberWithStats[]> {
  return sendToWorker('getMembers', { sessionId })
}

const desktopImportHost: ImportWriteHost = {
  getUserDataDir: () => getPathProvider().getUserDataDir(),
  assertCompatible: assertDataDirCompatibleNow,
  raiseCurrentChatDbCompatibilityGate(schemaVersion) {
    raiseChatDbCompatibilityGate(
      getPathProvider(),
      createDesktopRuntimeIdentity(getDesktopAppVersion(app.getVersion())),
      schemaVersion
    )
  },
  deleteSessionDatabaseFiles: deleteImportedSession,
}

/**
 * 流式导入聊天记录
 * @param filePath 文件路径
 * @param onProgress 进度回调
 * @param formatOptions 格式特定选项（如 Telegram 的 chatIndex）
 */
export async function streamImport(
  filePath: string,
  onProgress?: (progress: ParseProgress) => void,
  formatOptions?: Record<string, unknown>,
  externalSessionId?: string,
  sessionGapThreshold?: number
): Promise<StreamImportResult> {
  return trackWork(
    runImportWrite<StreamImportResult>(
      desktopImportHost,
      () =>
        sendToWorker(
          'streamImport',
          { filePath, formatOptions, externalSessionId, sessionGapThreshold },
          { onProgress }
        ),
      () => ({ success: false, error: IMPORT_IN_PROGRESS_ERROR_KEY })
    )
  )
}

export async function autoImport(
  filePath: string,
  onProgress?: (progress: ParseProgress) => void,
  formatOptions?: Record<string, unknown>,
  explicitSessionId?: string,
  sessionGapThreshold?: number
): Promise<AutoImportResult> {
  return trackWork(
    runImportWrite<AutoImportResult>(
      desktopImportHost,
      () =>
        sendToWorker('autoImport', { filePath, formatOptions, explicitSessionId, sessionGapThreshold }, { onProgress }),
      () => ({ success: false, error: IMPORT_IN_PROGRESS_ERROR_KEY })
    )
  )
}

import type { BatchProgress as DesktopAutoImportBatchProgress } from './commands'
import type { WorkerAutoImportBatchItem as DesktopAutoImportBatchItem } from './import'
export type { DesktopAutoImportBatchProgress, DesktopAutoImportBatchItem }

export async function autoImportBatch(
  batchId: string,
  items: DesktopAutoImportBatchItem[],
  onProgress?: (progress: DesktopAutoImportBatchProgress) => void,
  options?: { concurrency?: number; sessionGapThreshold?: number }
): Promise<AutoImportBatchItemResult[]> {
  return trackWork(
    runImportWrite<AutoImportBatchItemResult[]>(
      desktopImportHost,
      () =>
        sendToWorker(
          'autoImportBatch',
          {
            batchId,
            items,
            concurrency: options?.concurrency ?? resolveDefaultBatchConcurrency(items.length),
            sessionGapThreshold: options?.sessionGapThreshold,
          },
          { onProgress }
        ),

      () => items.map((item) => ({ id: item.id, status: 'failed', error: IMPORT_IN_PROGRESS_ERROR_KEY }))
    )
  )
}

/**
 * 在 worker 中执行共享 Push Import 写库语义；主进程持有全局导入锁，
 * 并在 worker 成功后完成数据目录兼容门禁更新。
 */
export async function pushImport(sessionId: string, payload: PushImportPayload): Promise<PushImportOutcome> {
  return trackWork(
    runImportWrite<PushImportOutcome>(
      desktopImportHost,
      () => sendToWorker('pushImport', { sessionId, payload }),
      () => ({ ok: false, reason: 'import_in_progress', message: 'Another import is already in progress' })
    )
  )
}

/**
 * 在 worker 中只读分析 JSON Push 请求，确保 Desktop dry-run 与正式写入使用同一套语义。
 */
export async function analyzePushImport(
  sessionId: string,
  payload: PushImportPayload
): Promise<PushImportAnalysisOutcome> {
  assertDataDirCompatibleNow()
  return sendToWorker('analyzePushImport', { sessionId, payload })
}

export async function deleteImportedSession(sessionId: string): Promise<void> {
  await closeDatabase(sessionId)
  const runtime = createDesktopRuntimeIdentity(getDesktopAppVersion(app.getVersion()))
  new DatabaseManager(getPathProvider(), {
    runtime,
    nativeBinding: resolveDesktopNativeBinding(),
  }).deleteSessionDatabaseFiles(sessionId)
}

export interface SearchMessageResult {
  id: number
  senderId: number
  senderName: string
  senderPlatformId: string
  senderAliases: string[]
  senderAvatar: string | null
  content: string
  timestamp: number
  type: number
  replyToMessageId: string | null
  replyToContent: string | null
  replyToSenderName: string | null
}

/**
 * 关键词搜索消息
 */
export async function searchMessages(
  sessionId: string,
  keywords: string[],
  filter?: TimeFilter,
  limit?: number,
  offset?: number,
  senderId?: number
): Promise<{ messages: SearchMessageResult[]; total: number }> {
  return sendToWorker('searchMessages', { sessionId, keywords, filter, limit, offset, senderId })
}

/**
 * 深度搜索消息（LIKE 子串匹配，速度较慢但不会遗漏）
 */
export async function deepSearchMessages(
  sessionId: string,
  keywords: string[],
  filter?: TimeFilter,
  limit?: number,
  offset?: number,
  senderId?: number
): Promise<{ messages: SearchMessageResult[]; total: number }> {
  return sendToWorker('deepSearchMessages', { sessionId, keywords, filter, limit, offset, senderId })
}

/**
 * 获取消息上下文
 * 支持单个或批量消息 ID，返回合并去重后的上下文消息
 */
export async function getMessageContext(
  sessionId: string,
  messageIds: number | number[],
  contextSize?: number
): Promise<SearchMessageResult[]> {
  return sendToWorker('getMessageContext', { sessionId, messageIds, contextSize })
}

/**
 * 获取搜索结果的上下文消息（会话感知 + 区间合并去重）
 */
export async function getSearchMessageContext(
  sessionId: string,
  messageIds: number[],
  contextBefore?: number,
  contextAfter?: number
): Promise<SearchMessageResult[]> {
  return sendToWorker('getSearchMessageContext', { sessionId, messageIds, contextBefore, contextAfter })
}

/**
 * 获取最近消息（用于概览性问题）
 */
export async function getRecentMessages(
  sessionId: string,
  filter?: TimeFilter,
  limit?: number
): Promise<{ messages: SearchMessageResult[]; total: number }> {
  return sendToWorker('getRecentMessages', { sessionId, filter, limit })
}

/**
 * 获取两个成员之间的对话
 */
export async function getConversationBetween(
  sessionId: string,
  memberId1: number,
  memberId2: number,
  filter?: TimeFilter,
  limit?: number
): Promise<{ messages: SearchMessageResult[]; total: number; member1Name: string; member2Name: string }> {
  return sendToWorker('getConversationBetween', { sessionId, memberId1, memberId2, filter, limit })
}

export interface SQLResult {
  columns: string[]
  rows: any[][]
  rowCount: number
  duration: number
  limited: boolean
}

export interface TableSchema {
  name: string
  columns: {
    name: string
    type: string
    notnull: boolean
    pk: boolean
  }[]
}

/**
 * 执行用户 SQL 查询
 */
export async function executeRawSQL(sessionId: string, sql: string, maxRows?: number): Promise<SQLResult> {
  return sendToWorker('executeRawSQL', { sessionId, sql, maxRows })
}

/**
 * 获取数据库 Schema
 */
export async function getSchema(sessionId: string): Promise<TableSchema[]> {
  return sendToWorker('getSchema', { sessionId })
}

// ==================== AI 工具专用查询函数 ====================

export type { SessionMessagesResult } from './query/session'

export async function getSegmentMessages(
  sessionId: string,
  segmentId: number,
  limit?: number
): Promise<import('./query/session').SessionMessagesResult | null> {
  return sendToWorker('getSegmentMessages', { sessionId, segmentId, limit })
}

/**
 * 会话摘要结果类型（用于 AI 工具）
 */
export interface SessionSummaryItem {
  id: number
  startTs: number
  endTs: number
  messageCount: number
  participants: string[]
  summary: string | null
}

/**
 * 获取带摘要的会话列表（用于 AI 工具）
 */
export async function getSegmentSummaries(
  sessionId: string,
  options: {
    limit?: number
    timeFilter?: { startTs: number; endTs: number }
  }
): Promise<SessionSummaryItem[]> {
  return sendToWorker('getSegmentSummaries', { sessionId, options })
}

// ==================== 导出 API ====================

export interface ExportFileParams {
  sessionId: string
  sessionName: string
  outputDir: string
  format?: 'txt' | 'json' | 'markdown'
  timeFilter?: { startTs: number; endTs: number }
}

export async function exportFilterResultToFile(
  params: ExportFileParams
): Promise<{ success: boolean; filePath?: string; error?: string }> {
  return sendToWorker('exportFilterResultToFile', params)
}

// ==================== 增量导入 ====================

/**
 * 增量导入分析结果
 */
export interface IncrementalAnalyzeResult {
  newMessageCount: number
  duplicateCount: number
  totalInFile: number
  platform?: string
  error?: string
}

/**
 * 分析增量导入（检测去重后能新增多少消息）
 */
export async function analyzeIncrementalImport(sessionId: string, filePath: string): Promise<IncrementalAnalyzeResult> {
  return sendToWorker('analyzeIncrementalImport', { sessionId, filePath })
}

export type { ImportOptions, IncrementalImportResult }

/**
 * 执行增量导入
 */
export async function incrementalImport(
  sessionId: string,
  filePath: string,
  onProgress?: (progress: ParseProgress) => void,
  options?: ImportOptions
): Promise<IncrementalImportResult> {
  return trackWork(
    runImportWrite<IncrementalImportResult>(
      desktopImportHost,
      () => sendToWorker('incrementalImport', { sessionId, filePath, options }, { onProgress }),
      () => ({ success: false, newMessageCount: 0, error: IMPORT_IN_PROGRESS_ERROR_KEY })
    )
  )
}

/**
 * Dry-run analysis result for new sessions
 */
export interface AnalyzeNewImportResult {
  totalMessages: number
  newMessageCount: number
  duplicateCount: number
  totalMembers: number
  meta: { name: string; platform: string; type: string } | null
  error?: string
}

/**
 * Analyze a new import file without writing to DB (dry-run)
 */
export async function analyzeNewImport(filePath: string): Promise<AnalyzeNewImportResult> {
  return sendToWorker('analyzeNewImport', { filePath })
}
