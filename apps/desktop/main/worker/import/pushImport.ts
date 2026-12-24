import * as fs from 'node:fs'
import * as path from 'node:path'
import { BetterSqliteAdapter } from '@openchatlab/node-runtime/src/better-sqlite3-adapter'
import { getDbPath, refreshImportCaches } from './utils'
import {
  executeAnalyzePushImport,
  executePushImportUnlocked,
  type PushImportAnalysisOutcome,
  type PushImportExecutionDeps,
  type PushImportOutcome,
  type PushImportPayload,
} from '@openchatlab/node-runtime/src/services/push-importer'
import { closeDatabase, openRawDatabase } from '../core/dbCore'

function createPushImportExecutionDeps(): PushImportExecutionDeps {
  return {
    getDbPath,
    postImportHook: refreshImportCaches,
    openDatabase(id, options) {
      const dbPath = getDbPath(id)
      if (!options.create && !fs.existsSync(dbPath)) throw new Error(`Session database not found: ${id}`)
      if (!options.readonly) {
        closeDatabase(id)
        fs.mkdirSync(path.dirname(dbPath), { recursive: true })
      }
      const db = options.readonly === undefined ? openRawDatabase(dbPath) : openRawDatabase(dbPath, options)
      return new BetterSqliteAdapter(db)
    },
    deleteDatabase(id) {
      closeDatabase(id)
      const dbPath = getDbPath(id)
      for (const suffix of ['', '-wal', '-shm']) {
        fs.rmSync(dbPath + suffix, { force: true })
      }
    },
  }
}

export async function pushImport(sessionId: string, payload: PushImportPayload): Promise<PushImportOutcome> {
  return executePushImportUnlocked(createPushImportExecutionDeps(), sessionId, payload)
}

/** 只读复用 Push Import 的校验、去重和成员推断，不刷新缓存也不创建数据库。 */
export async function analyzePushImport(
  sessionId: string,
  payload: PushImportPayload
): Promise<PushImportAnalysisOutcome> {
  return executeAnalyzePushImport(createPushImportExecutionDeps(), sessionId, payload)
}
