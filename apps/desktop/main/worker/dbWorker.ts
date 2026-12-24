/**
 * 数据库 Worker 线程
 * 在独立线程中执行数据库操作，避免阻塞主进程
 *
 * 本文件作为 Worker 入口，负责：
 * 1. 初始化数据库目录
 * 2. 接收主进程消息
 * 3. 分发到对应的查询模块
 * 4. 返回结果
 */

import * as path from 'path'
import { parentPort, workerData } from 'worker_threads'
import { initDbDir, closeDatabase, closeAllDatabases, getCacheDir, getDbPath } from './core'
import { getDbFileVersion, getOrComputeAnalysisCache, initNlpDir } from '@openchatlab/node-runtime'
import type { Command, Handlers, WorkerMessage } from './commands'
import {
  getMemberActivity,
  getHourlyActivity,
  getDailyActivity,
  getWeekdayActivity,
  getMonthlyActivity,
  getMessageTypeDistribution,
  getTimeRange,
  getMemberNameHistory,
  getAllSessions,
  getSession,
  getChatOverview,
  searchMessages,
  deepSearchMessages,
  getMessageContext,
  getSearchMessageContext,
  getRecentMessages,
  getConversationBetween,
  getMembers,
  executeRawSQL,
  getSchema,
  executePluginQuery,
  getSegmentSummariesInWorker,
  getSegmentMessages,
  exportFilterResultToFile,
} from './query'
import {
  streamImport,
  autoImport,
  autoImportBatch,
  analyzeIncrementalImport,
  incrementalImport,
  analyzeNewImport,
  analyzePushImport,
  pushImport,
} from './import'

const importBatchControllers = new Map<string, AbortController>()

initDbDir(workerData.dbDir, workerData.cacheDir, workerData.tempDir, workerData.nativeBinding, workerData.logsDir)

// 初始化 NLP 词库目录
if (workerData.nlpDir) {
  initNlpDir(workerData.nlpDir)
}

// ==================== 分析结果缓存 ====================

const ANALYSIS_CACHE_PREFIX = 'analysis:'

// 缓存版本指纹的代码维度：随发布版本变化，使查询逻辑变更后的旧缓存失效。
const APP_VERSION: string = workerData?.appVersion ?? ''

function getQueryCacheDir(): string {
  const cacheDir = getCacheDir()
  return cacheDir ? path.join(cacheDir, 'query') : ''
}

const LOCAL_TIME_QUERIES = new Set<Command>([
  'getHourlyActivity',
  'getDailyActivity',
  'getWeekdayActivity',
  'getMonthlyActivity',
])

const CACHEABLE_QUERIES = new Set<Command>([
  ...LOCAL_TIME_QUERIES,
  'getMemberActivity',
  'getMessageTypeDistribution',
  'getTimeRange',
])

function analysisCacheVersion(type: Command, sessionId: string): string {
  const version = APP_VERSION + '|' + getDbFileVersion(getDbPath(sessionId))
  return LOCAL_TIME_QUERIES.has(type) ? version + '|' + Intl.DateTimeFormat().resolvedOptions().timeZone : version
}

function buildAnalysisCacheKey(type: string, payload: any): string {
  const parts = [ANALYSIS_CACHE_PREFIX + type]
  // 标准 filter 对象（大多数分析查询）
  const filter = payload.filter || payload.timeFilter
  if (filter) {
    if (filter.startTs !== undefined) parts.push(`s${filter.startTs}`)
    if (filter.endTs !== undefined) parts.push(`e${filter.endTs}`)
    if (filter.memberId !== undefined && filter.memberId !== null) {
      parts.push(`m${filter.memberId}`)
    }
  }
  return parts.join(':')
}
const handlers: Handlers = {
  getMemberActivity: (p) => getMemberActivity(p.sessionId, p.filter),
  getHourlyActivity: (p) => getHourlyActivity(p.sessionId, p.filter),
  getDailyActivity: (p) => getDailyActivity(p.sessionId, p.filter),
  getWeekdayActivity: (p) => getWeekdayActivity(p.sessionId, p.filter),
  getMonthlyActivity: (p) => getMonthlyActivity(p.sessionId, p.filter),
  getMessageTypeDistribution: (p) => getMessageTypeDistribution(p.sessionId, p.filter),
  getTimeRange: (p) => getTimeRange(p.sessionId),
  getMemberNameHistory: (p) => getMemberNameHistory(p.sessionId, p.memberId),
  getAllSessions: () => getAllSessions(),
  getSession: (p) => getSession(p.sessionId),
  getChatOverview: (p) => getChatOverview(p.sessionId, p.topN),
  closeDatabase: (p) => {
    closeDatabase(p.sessionId)
    return true
  },
  closeAll: () => {
    closeAllDatabases()
    return true
  },
  cancelAutoImportBatch: (p) => {
    importBatchControllers.get(p.batchId)?.abort()
    return true
  },
  getMembers: (p) => getMembers(p.sessionId),
  searchMessages: (p) => searchMessages(p.sessionId, p.keywords, p.filter, p.limit, p.offset, p.senderId),
  getMessageContext: (p) => getMessageContext(p.sessionId, p.messageIds, p.contextSize),
  getSearchMessageContext: (p) => getSearchMessageContext(p.sessionId, p.messageIds, p.contextBefore, p.contextAfter),
  getRecentMessages: (p) => getRecentMessages(p.sessionId, p.filter, p.limit),
  getConversationBetween: (p) => getConversationBetween(p.sessionId, p.memberId1, p.memberId2, p.filter, p.limit),
  executeRawSQL: (p) => executeRawSQL(p.sessionId, p.sql, p.maxRows),
  getSchema: (p) => getSchema(p.sessionId),
  pluginQuery: (p) => executePluginQuery(p.sessionId, p.sql, p.params),
  getSegmentSummaries: (p) => getSegmentSummariesInWorker(p.sessionId, p.options),
  getSegmentMessages: (p) => getSegmentMessages(p.sessionId, p.segmentId, p.limit),
  deepSearchMessages: (p) => deepSearchMessages(p.sessionId, p.keywords, p.filter, p.limit, p.offset, p.senderId),
  streamImport: (p, id) => streamImport(p.filePath, id, p.formatOptions, p.externalSessionId, p.sessionGapThreshold),
  autoImport: (p, id) => autoImport(p.filePath, id, p.formatOptions, p.explicitSessionId, p.sessionGapThreshold),
  autoImportBatch: async (p, id) => {
    const controller = new AbortController()
    importBatchControllers.set(p.batchId, controller)
    try {
      return await autoImportBatch(p.items, id, p.concurrency, p.sessionGapThreshold, controller.signal)
    } finally {
      importBatchControllers.delete(p.batchId)
    }
  },
  analyzePushImport: (p) => analyzePushImport(p.sessionId, p.payload),
  pushImport: (p) => pushImport(p.sessionId, p.payload),
  analyzeIncrementalImport: (p, id) => analyzeIncrementalImport(p.sessionId, p.filePath, id),
  incrementalImport: (p, id) => incrementalImport(p.sessionId, p.filePath, id, p.options),
  analyzeNewImport: (p, id) => analyzeNewImport(p.filePath, id),
  exportFilterResultToFile: async (p) => exportFilterResultToFile(p),
}
parentPort?.on('message', async <K extends Command>({ id, type, payload }: WorkerMessage<K>) => {
  try {
    const handler = handlers[type]
    if (!Object.hasOwn(handlers, type)) throw new Error('Unknown worker command')
    const execute = () => handler(payload, id)
    const cacheDir = getQueryCacheDir()
    const result =
      CACHEABLE_QUERIES.has(type) && cacheDir && 'sessionId' in payload && payload.sessionId
        ? getOrComputeAnalysisCache(
            payload.sessionId,
            buildAnalysisCacheKey(type, payload),
            cacheDir,
            analysisCacheVersion(type, payload.sessionId),
            execute
          )
        : await execute()
    parentPort?.postMessage({ id, success: true, result })
  } catch (error) {
    parentPort?.postMessage({
      id,
      success: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
})

// 进程退出时关闭所有数据库连接
process.on('exit', () => {
  closeAllDatabases()
})
