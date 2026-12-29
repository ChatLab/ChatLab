import { MessageType } from '@openchatlab/shared-types'
import type { DatabaseAdapter } from '../../interfaces'
import { buildSystemMessageFilter } from '../filters'
import { solarTerm } from '../achievements/resources'
import type { MonthlyRow } from './journey'

// Only retain the two endpoints. A repeated platform ID cannot identify a message.
function previousReply(db: DatabaseAdapter, start: number, end: number) {
  const row = db
    .prepare(
      `SELECT
      a.id AS originalId, r.id AS replyId, a.type AS originalType, r.type AS replyType,
      a.ts AS originalTs, COALESCE(NULLIF(s.group_nickname,''),s.account_name,s.platform_id) AS originalName,
      r.ts AS replyTs, COALESCE(NULLIF(t.group_nickname,''),t.account_name,t.platform_id) AS replyName,
      julianday(date(r.ts,'unixepoch','localtime')) - julianday(date(a.ts,'unixepoch','localtime')) AS days
    FROM message r
    JOIN message a ON a.platform_message_id=r.reply_to_message_id
    JOIN member s ON s.id=a.sender_id
    JOIN member t ON t.id=r.sender_id
    WHERE r.ts BETWEEN ? AND ? AND a.ts < ?
      AND r.reply_to_message_id <> '' AND NOT EXISTS (
        SELECT 1 FROM message z WHERE z.platform_message_id=a.platform_message_id AND z.id<>a.id AND z.ts<=?
      )
      AND a.type NOT IN (${MessageType.SYSTEM},${MessageType.RECALL})
      AND r.type NOT IN (${MessageType.SYSTEM},${MessageType.RECALL})
      AND COALESCE(s.account_name,'') <> '系统消息' AND COALESCE(t.account_name,'') <> '系统消息'
    ORDER BY days DESC, r.ts, r.id LIMIT 1`
    )
    .get(start, end, start, end)
  if (!row) return
  return {
    days: Number(row.days),
    messageIds:
      row.originalType === MessageType.TEXT && row.replyType === MessageType.TEXT
        ? ([Number(row.originalId), Number(row.replyId)] as const)
        : undefined,
    original: { ts: Number(row.originalTs), name: String(row.originalName) },
    reply: { ts: Number(row.replyTs), name: String(row.replyName) },
  }
}

interface HistoryDay {
  date: string
  firstMessageTs: number
  lastMessageTs: number
  messageCount: number
  speakers: string | null
}

// Group by real civil date once. Folding different years before comparing speakers
// would invent mutual days. Derive Journey's monthly totals from the same rows.
export function queryAnnualHistory(db: DatabaseAdapter, end: number, gaps: boolean) {
  const year = new Date(end * 1000).getFullYear()
  const days = db
    .prepare(
      `SELECT date, COUNT(*) AS messageCount, MIN(ts) AS firstMessageTs,
        MAX(ts) AS lastMessageTs, GROUP_CONCAT(DISTINCT speaker) AS speakers
      FROM (
        SELECT date(msg.ts,'unixepoch','localtime') AS date, msg.ts,
          CASE WHEN msg.type NOT IN (${MessageType.SYSTEM},${MessageType.RECALL}) THEN msg.sender_id END AS speaker
        FROM message msg JOIN member m ON m.id=msg.sender_id
        ${buildSystemMessageFilter('WHERE msg.ts <= ?')} LIMIT -1
      ) GROUP BY date ORDER BY date`
    )
    .all(end) as unknown as HistoryDay[]
  const months = new Map<string, MonthlyRow>()
  const speakers = new Set<string>()
  const dates = new Map<string, string>()
  const dualYears = new Set<number>()
  const terms = new Map<number, string>()
  let supported = !gaps
  let mutualDays = 0
  for (const d of days) {
    const month = d.date.slice(0, 7)
    const row = months.get(month) ?? {
      month,
      activeDays: 0,
      messageCount: 0,
      firstMessageTs: d.firstMessageTs,
      lastMessageTs: 0,
    }
    row.activeDays++
    row.messageCount += d.messageCount
    row.lastMessageTs = d.lastMessageTs
    months.set(month, row)
    if (!d.speakers) continue
    const present = d.speakers.split(',')
    for (const id of present) speakers.add(id)
    if (present.length !== 2) continue
    mutualDays++
    dualYears.add(Number(d.date.slice(0, 4)))
    const key = d.date.slice(5)
    if (!dates.has(key)) dates.set(key, d.date)
    if (supported && terms.size < 24) {
      const index = solarTerm(new Date(d.date))
      if (index === undefined) supported = false
      else if (index >= 0 && !terms.has(index)) terms.set(index, d.date)
    }
  }
  const pair = speakers.size === 2
  const reply = pair ? previousReply(db, new Date(year, 0, 1).getTime() / 1000, end) : undefined
  const fold = !reply && pair && dualYears.size > 1 && dualYears.has(year)
  const completed = Array.from(terms.entries()).at(-1)
  const showTerms = fold && supported && terms.size === 24 && completed?.[1].startsWith(year + '-')
  // A later record may establish the end boundary, but never contributes to the counts.
  const covered =
    !gaps &&
    days[0]?.date <= `${year - 5}-01-01` &&
    Array.from({ length: 6 }, (_, i) => year - i).every((y) => dualYears.has(y)) &&
    end < Date.now() / 1000 &&
    !!db.prepare('SELECT 1 FROM message WHERE ts > ? AND ts <= ? LIMIT 1').get(end, Math.floor(Date.now() / 1000))
  return {
    months: Array.from(months.values()),
    history: {
      reply,
      dates: fold ? Array.from(dates.values()) : [],
      // Keep each year's actual daily volume separate from the first mutual dates.
      calendarDays: fold && !showTerms ? days.map(({ date, messageCount }) => ({ date, messageCount })) : [],
      terms: showTerms ? Array.from({ length: 24 }, (_, i) => terms.get(i)!) : undefined,
      verifyThousand: pair && !gaps && mutualDays >= 1000,
      covered: pair && covered,
    },
  }
}
