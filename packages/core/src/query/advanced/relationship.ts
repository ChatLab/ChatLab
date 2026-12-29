/**
 * 关系分析模块（私聊专属，平台无关）
 * 基于会话索引统计双方的主动发起、收尾、破冰、响应时延、锲而不舍行为
 */

import type { TimeFilter } from '@openchatlab/shared-types'
import type { DatabaseAdapter } from '../../interfaces'
import { SYSTEM_MSG_FILTER, TEXT_ONLY_FILTER } from '../message-sql'

export interface RelationshipMonthStats {
  month: string
  members: Array<{ memberId: number; initiateCount: number }>
  totalSessions: number
}

export interface IceBreakerItem {
  month: string
  memberId: number
  name: string
  count: number
}

export interface ResponseLatencyMember {
  memberId: number
  name: string
  avgResponseTime: number
}

export interface PerseveranceMember {
  memberId: number
  name: string
  totalDoubleTexts: number
}

export interface MonthlyResponseLatency {
  month: string
  members: Array<{ memberId: number; name: string; avgResponseTime: number; responseCount: number }>
}

export interface MonthlyPerseverance {
  month: string
  members: Array<{ memberId: number; name: string; doubleTextCount: number }>
}

export interface RelationshipOptions {
  perseveranceThreshold?: number
  /** Clip indexed sessions to the report year and leave ambiguous speakers unassigned. */
  annualReport?: boolean
}

export interface RelationshipStats {
  months: RelationshipMonthStats[]
  members: Array<{ memberId: number; name: string; totalInitiateCount: number; totalCloseCount: number }>
  totalSessions: number
  hasSessionIndex: boolean
  iceBreakers: IceBreakerItem[]
  responseLatency: ResponseLatencyMember[]
  perseverance: PerseveranceMember[]
  monthlyResponseLatency: MonthlyResponseLatency[]
  monthlyPerseverance: MonthlyPerseverance[]
}

const ICE_BREAK_THRESHOLD = 24 * 60 * 60
const DEFAULT_PERSEVERANCE_THRESHOLD = 300

// Keep a mixed timestamp as a gap, so its neighbors cannot turn into a spurious reply.
function reportMoments(extra = '') {
  return `SELECT mc.segment_id, msg.ts, MIN(msg.id) AS id,
                 CASE WHEN MIN(msg.sender_id) = MAX(msg.sender_id) THEN MIN(msg.sender_id) END AS sender_id
          FROM message_context mc JOIN message msg ON msg.id = mc.message_id
          JOIN member m ON msg.sender_id = m.id
          WHERE msg.ts BETWEEN ? AND ? AND ${SYSTEM_MSG_FILTER} ${extra}
          GROUP BY mc.segment_id, msg.ts`
}

export function getRelationshipStats(
  db: DatabaseAdapter,
  filter?: TimeFilter,
  options?: RelationshipOptions
): RelationshipStats {
  const perseveranceThreshold = options?.perseveranceThreshold ?? DEFAULT_PERSEVERANCE_THRESHOLD
  const emptyResult: RelationshipStats = {
    months: [],
    members: [],
    totalSessions: 0,
    hasSessionIndex: false,
    iceBreakers: [],
    responseLatency: [],
    perseverance: [],
    monthlyResponseLatency: [],
    monthlyPerseverance: [],
  }

  const sessionCount = db.prepare('SELECT COUNT(*) as count FROM segment').get() as { count: number } | undefined
  if (!sessionCount || sessionCount.count === 0) return emptyResult

  const timeConditions: string[] = []
  const params: (number | string)[] = []

  if (filter?.startTs !== undefined) {
    timeConditions.push('cs.start_ts >= ?')
    params.push(filter.startTs)
  }
  if (filter?.endTs !== undefined) {
    timeConditions.push('cs.start_ts <= ?')
    params.push(filter.endTs)
  }

  const whereClause = timeConditions.length > 0 ? `WHERE ${timeConditions.join(' AND ')}` : ''

  const year =
    options?.annualReport && filter?.startTs !== undefined && filter.endTs !== undefined
      ? [filter.startTs, filter.endTs]
      : undefined
  const segmentRows = db
    .prepare(
      year
        ? `SELECT DISTINCT segment_id, FIRST_VALUE(ts) OVER w AS start_ts, LAST_VALUE(ts) OVER w AS end_ts,
              FIRST_VALUE(sender_id) OVER w AS initiator_id, LAST_VALUE(sender_id) OVER w AS closer_id
       FROM (${reportMoments()})
       WINDOW w AS (PARTITION BY segment_id ORDER BY ts ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
       ORDER BY start_ts`
        : `SELECT cs.id AS segment_id, cs.start_ts, cs.end_ts,
              (SELECT m.sender_id FROM message_context mc JOIN message m ON m.id = mc.message_id
               WHERE mc.segment_id = cs.id ORDER BY m.ts ASC, m.id ASC LIMIT 1) AS initiator_id,
              (SELECT m.sender_id FROM message_context mc JOIN message m ON m.id = mc.message_id
               WHERE mc.segment_id = cs.id ORDER BY m.ts DESC, m.id DESC LIMIT 1) AS closer_id
       FROM segment cs ${whereClause} ORDER BY cs.start_ts ASC`
    )
    .all(...(year ?? params)) as Array<{
    segment_id: number
    start_ts: number
    end_ts: number
    initiator_id: number | null
    closer_id: number | null
  }>

  const memberNames = new Map<number, string>()
  const memberRows = db
    .prepare('SELECT id, COALESCE(group_nickname, account_name, platform_id) as name FROM member')
    .all() as Array<{ id: number; name: string }>
  for (const row of memberRows) memberNames.set(row.id, row.name)

  const monthMap = new Map<string, { initiateMap: Map<number, number>; totalSessions: number }>()
  const memberInitTotals = new Map<number, number>()
  const memberCloseTotals = new Map<number, number>()
  const iceBreakMap = new Map<string, Map<number, number>>()
  let prevEndTs: number | null = null

  for (const row of segmentRows) {
    const month = toLocalMonth(row.start_ts)
    if (!monthMap.has(month)) monthMap.set(month, { initiateMap: new Map(), totalSessions: 0 })
    const ms = monthMap.get(month)!
    ms.totalSessions++

    if (row.initiator_id !== null) {
      ms.initiateMap.set(row.initiator_id, (ms.initiateMap.get(row.initiator_id) ?? 0) + 1)
      memberInitTotals.set(row.initiator_id, (memberInitTotals.get(row.initiator_id) ?? 0) + 1)
    }
    if (row.closer_id !== null) {
      memberCloseTotals.set(row.closer_id, (memberCloseTotals.get(row.closer_id) ?? 0) + 1)
    }
    if (prevEndTs !== null && row.initiator_id !== null && row.start_ts - prevEndTs > ICE_BREAK_THRESHOLD) {
      if (!iceBreakMap.has(month)) iceBreakMap.set(month, new Map())
      const mMap = iceBreakMap.get(month)!
      mMap.set(row.initiator_id, (mMap.get(row.initiator_id) ?? 0) + 1)
    }
    prevEndTs = row.end_ts
  }

  const allMemberIds = new Set<number>()
  for (const id of memberInitTotals.keys()) allMemberIds.add(id)
  for (const id of memberCloseTotals.keys()) allMemberIds.add(id)

  const monthKeys = Array.from(monthMap.keys()).sort((a, b) => b.localeCompare(a))
  const months: RelationshipMonthStats[] = monthKeys.map((month) => {
    const ms = monthMap.get(month)!
    const members = Array.from(allMemberIds).map((memberId) => ({
      memberId,
      initiateCount: ms.initiateMap.get(memberId) ?? 0,
    }))
    return { month, members, totalSessions: ms.totalSessions }
  })

  const members = Array.from(allMemberIds)
    .map((memberId) => ({
      memberId,
      name: memberNames.get(memberId) ?? `Unknown(${memberId})`,
      totalInitiateCount: memberInitTotals.get(memberId) ?? 0,
      totalCloseCount: memberCloseTotals.get(memberId) ?? 0,
    }))
    .sort((a, b) => b.totalInitiateCount - a.totalInitiateCount)

  const iceBreakers: IceBreakerItem[] = []
  for (const month of monthKeys) {
    const mMap = iceBreakMap.get(month)
    if (!mMap) continue
    for (const [memberId, count] of mMap) {
      iceBreakers.push({ month, memberId, name: memberNames.get(memberId) ?? `Unknown(${memberId})`, count })
    }
  }

  const segmentIdList = segmentRows.map((r) => r.segment_id)
  const msgStats = queryMessageLevelStats(db, segmentIdList, memberNames, perseveranceThreshold, year)

  return {
    months,
    members,
    totalSessions: segmentRows.length,
    hasSessionIndex: true,
    iceBreakers,
    ...msgStats,
  }
}

function queryMessageLevelStats(
  db: DatabaseAdapter,
  segmentIds: number[],
  memberNames: Map<number, string>,
  perseveranceThreshold: number,
  year?: number[]
): {
  responseLatency: ResponseLatencyMember[]
  perseverance: PerseveranceMember[]
  monthlyResponseLatency: MonthlyResponseLatency[]
  monthlyPerseverance: MonthlyPerseverance[]
} {
  const empty = {
    responseLatency: [],
    perseverance: [],
    monthlyResponseLatency: [],
    monthlyPerseverance: [],
  }
  if (segmentIds.length === 0) return empty

  // The report already selects all moments in its date range. Repeating the range per
  // batch of segment IDs would rescan the full year for each batch.
  const batchSize = year ? segmentIds.length : 500
  const responseTotals = new Map<number, { sum: number; count: number }>()
  const dtTotals = new Map<number, number>()
  const monthlyRespMap = new Map<string, Map<number, { sum: number; count: number }>>()
  const monthlyDtMap = new Map<string, Map<number, number>>()

  for (let i = 0; i < segmentIds.length; i += batchSize) {
    const values = year ?? segmentIds.slice(i, i + batchSize)
    const source = year
      ? reportMoments(`AND ${TEXT_ONLY_FILTER}`)
      : `SELECT mc.segment_id, m.id, m.sender_id, m.ts
         FROM message_context mc JOIN message m ON m.id = mc.message_id
         WHERE mc.segment_id IN (${values.map(() => '?').join(',')}) AND m.type = 0`
    const lag = `WITH msg_lag AS (
                   SELECT sender_id, ts, LAG(sender_id) OVER w AS prev_sender_id, LAG(ts) OVER w AS prev_ts
                   FROM (${source})
                   WINDOW w AS (PARTITION BY segment_id ORDER BY ts, id)
                 )`
    const latencyRows = db
      .prepare(
        `${lag}
         SELECT strftime('%Y-%m', datetime(ts, 'unixepoch', 'localtime')) AS month,
                sender_id AS responder_id, SUM(ts - prev_ts) AS total_time, COUNT(*) AS response_count
         FROM msg_lag WHERE prev_sender_id IS NOT NULL AND sender_id != prev_sender_id
         GROUP BY month, responder_id`
      )
      .all(...values) as Array<{ month: string; responder_id: number; total_time: number; response_count: number }>

    for (const row of latencyRows) {
      const existing = responseTotals.get(row.responder_id)
      if (existing) {
        existing.sum += row.total_time
        existing.count += row.response_count
      } else responseTotals.set(row.responder_id, { sum: row.total_time, count: row.response_count })

      if (!monthlyRespMap.has(row.month)) monthlyRespMap.set(row.month, new Map())
      const mMap = monthlyRespMap.get(row.month)!
      const mExisting = mMap.get(row.responder_id)
      if (mExisting) {
        mExisting.sum += row.total_time
        mExisting.count += row.response_count
      } else mMap.set(row.responder_id, { sum: row.total_time, count: row.response_count })
    }

    const dtRows = db
      .prepare(
        `${lag}
         SELECT strftime('%Y-%m', datetime(ts, 'unixepoch', 'localtime')) AS month,
                sender_id, COUNT(*) AS double_text_count
         FROM msg_lag WHERE prev_sender_id IS NOT NULL AND sender_id = prev_sender_id AND (ts - prev_ts) >= ?
         GROUP BY month, sender_id`
      )
      .all(...values, perseveranceThreshold) as Array<{ month: string; sender_id: number; double_text_count: number }>

    for (const row of dtRows) {
      dtTotals.set(row.sender_id, (dtTotals.get(row.sender_id) ?? 0) + row.double_text_count)
      if (!monthlyDtMap.has(row.month)) monthlyDtMap.set(row.month, new Map())
      const mMap = monthlyDtMap.get(row.month)!
      mMap.set(row.sender_id, (mMap.get(row.sender_id) ?? 0) + row.double_text_count)
    }
  }

  const responseLatency: ResponseLatencyMember[] = Array.from(responseTotals.entries())
    .map(([memberId, { sum, count }]) => ({
      memberId,
      name: memberNames.get(memberId) ?? `Unknown(${memberId})`,
      avgResponseTime: Math.round(sum / count),
    }))
    .sort((a, b) => a.avgResponseTime - b.avgResponseTime)

  const perseverance: PerseveranceMember[] = Array.from(dtTotals.entries())
    .map(([memberId, count]) => ({
      memberId,
      name: memberNames.get(memberId) ?? `Unknown(${memberId})`,
      totalDoubleTexts: count,
    }))
    .sort((a, b) => b.totalDoubleTexts - a.totalDoubleTexts)

  const monthlyResponseLatency: MonthlyResponseLatency[] = Array.from(monthlyRespMap.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, mMap]) => ({
      month,
      members: Array.from(mMap.entries())
        .map(([memberId, { sum, count }]) => ({
          memberId,
          name: memberNames.get(memberId) ?? `Unknown(${memberId})`,
          avgResponseTime: Math.round(sum / count),
          responseCount: count,
        }))
        .sort((a, b) => a.avgResponseTime - b.avgResponseTime),
    }))

  const monthlyPerseverance: MonthlyPerseverance[] = Array.from(monthlyDtMap.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, mMap]) => ({
      month,
      members: Array.from(mMap.entries())
        .map(([memberId, count]) => ({
          memberId,
          name: memberNames.get(memberId) ?? `Unknown(${memberId})`,
          doubleTextCount: count,
        }))
        .sort((a, b) => b.doubleTextCount - a.doubleTextCount),
    }))

  return { responseLatency, perseverance, monthlyResponseLatency, monthlyPerseverance }
}

function toLocalMonth(ts: number): string {
  const d = new Date(ts * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
