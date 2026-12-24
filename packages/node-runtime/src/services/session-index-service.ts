/**
 * Shared session index service.
 *
 * Wraps core's session index operations with proper writable DB handling.
 */

import {
  generateSessionIndex as coreGenerateSessionIndex,
  generateIncrementalSessionIndex as coreGenerateIncrementalSessionIndex,
  clearSessionIndex as coreClearSessionIndex,
  getSessionIndexStats,
  normalizeSessionGapThreshold,
  type DatabaseAdapter,
} from '@openchatlab/core'
import type { SessionRuntimeAdapter } from './adapters'
import { appLogger } from '../logging/app-logger'

/** Keep each writer's transaction boundary. Only newly accepted timestamps can turn an append into a backfill. */
export function updateImportedSessionIndex(
  db: DatabaseAdapter,
  change:
    | { mode: 'create'; gapThreshold?: number; generate?: typeof coreGenerateSessionIndex }
    | { mode: 'append'; writtenCount: number; minWrittenTs: number; preWriteMaxTs: number }
): boolean {
  if (change.mode === 'append' && change.writtenCount === 0) return false
  try {
    if (change.mode === 'create') {
      const generate = change.generate ?? coreGenerateSessionIndex
      generate(db, normalizeSessionGapThreshold(change.gapThreshold))
    } else {
      const threshold = getSessionIndexStats(db).gapThreshold
      if (change.minWrittenTs < change.preWriteMaxTs) coreGenerateSessionIndex(db, threshold)
      else coreGenerateIncrementalSessionIndex(db, threshold)
    }
    return true
  } catch (error) {
    appLogger.warn('import', 'Failed to update the segment index during ' + change.mode, error)
    return false
  }
}

export function generateIndex(adapter: SessionRuntimeAdapter, sessionId: string, gapThreshold: number = 1800): number {
  const db = adapter.ensureWritable(sessionId)
  return coreGenerateSessionIndex(db, gapThreshold)
}

export function generateIncrementalIndex(
  adapter: SessionRuntimeAdapter,
  sessionId: string,
  gapThreshold: number = 1800
): number {
  const db = adapter.ensureWritable(sessionId)
  return coreGenerateIncrementalSessionIndex(db, gapThreshold)
}

export function clearIndex(adapter: SessionRuntimeAdapter, sessionId: string): void {
  const db = adapter.ensureWritable(sessionId)
  coreClearSessionIndex(db)
}

export interface SessionIndexStatusItem {
  sessionId: string
  hasIndex: boolean
  sessionCount: number
}

export function getAllIndexStats(adapter: SessionRuntimeAdapter): SessionIndexStatusItem[] {
  const ids = adapter.listSessionIds()
  return ids.map((sessionId) => {
    try {
      const db = adapter.ensureReadonly(sessionId)
      const stats = getSessionIndexStats(db)
      return { sessionId, hasIndex: stats.hasIndex, sessionCount: stats.sessionCount }
    } catch {
      return { sessionId, hasIndex: false, sessionCount: 0 }
    }
  })
}
