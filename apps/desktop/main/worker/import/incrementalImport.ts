/**
 * Incremental import — Electron worker adapter.
 *
 * Thin wrapper around @openchatlab/node-runtime IncrementalImporter.
 * Provides Electron-specific wiring: worker progress IPC, better-sqlite3
 * DB open, and overview cache hook.
 */

import { BetterSqliteAdapter } from '@openchatlab/node-runtime/src/better-sqlite3-adapter'
import {
  analyzeIncrementalImport as sharedAnalyze,
  incrementalImport as sharedImport,
} from '@openchatlab/node-runtime/src/import/incremental-importer'
import type {
  IncrementalImportDeps,
  IncrementalImportResult,
  IncrementalAnalyzeResult,
  ImportOptions,
  ImportProgressCallback,
} from '@openchatlab/node-runtime'
import { refreshImportCaches, sendProgress, getDbPath } from './utils'
import { closeDatabase, openRawDatabase } from '../core/dbCore'
import * as fs from 'fs'

export type { ImportOptions, IncrementalAnalyzeResult, IncrementalImportResult }

export function buildIncrementalDeps(requestId: string, onProgress?: ImportProgressCallback): IncrementalImportDeps {
  return {
    openDatabase(sessionId: string, readonly?: boolean) {
      const dbPath = getDbPath(sessionId)
      if (!fs.existsSync(dbPath)) {
        throw new Error(`Session database not found: ${sessionId}`)
      }
      if (!readonly) closeDatabase(sessionId)
      const db = openRawDatabase(dbPath, { readonly })
      try {
        if (!readonly) db.pragma('synchronous = NORMAL')
      } catch (error) {
        db.close()
        throw error
      }
      return new BetterSqliteAdapter(db)
    },
    onProgress: onProgress ?? ((progress) => sendProgress(requestId, progress)),
    postImportHook: refreshImportCaches,
  }
}

export async function analyzeIncrementalImport(
  sessionId: string,
  filePath: string,
  requestId: string
): Promise<IncrementalAnalyzeResult> {
  return sharedAnalyze(sessionId, filePath, buildIncrementalDeps(requestId))
}

export async function incrementalImport(
  sessionId: string,
  filePath: string,
  requestId: string,
  options?: ImportOptions,
  onProgress?: ImportProgressCallback
): Promise<IncrementalImportResult> {
  return sharedImport(sessionId, filePath, buildIncrementalDeps(requestId, onProgress), options)
}
