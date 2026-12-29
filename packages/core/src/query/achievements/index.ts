import { isSystemMessageContent } from '../../nlp/text-utils'
import { localDates } from './resources'
import { MessageType } from '@openchatlab/shared-types'
import type { DatabaseAdapter } from '../../interfaces'
import {
  type AchievementResult,
  Ledger,
  type Evidence,
  type Row,
  type Msg,
  localDay,
  dateKey,
  normalize,
  messageBody,
  withoutLinks,
} from './model'
import { Statistics } from './statistics'
import { References } from './references'
import { Conversations } from './conversation'
import { calendarRules } from './calendar'
import { annualRules } from './years'

export type { AchievementResult, Achievement } from './model'

// A fixed-size prefilter excludes one-off text without retaining message bodies.
// Collisions only admit extra candidates. All awards still compare exact text.
async function repeatedCandidates(db: DatabaseAdapter, cutoff: number, check?: () => void) {
  const seen = new Uint8Array(1 << 19),
    repeated = new Uint8Array(seen.length)
  function candidate(text: string, scan = false) {
    let hash = 2166136261
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
    const index = (hash >>> 3) & (seen.length - 1),
      bit = 1 << (hash & 7)
    if (scan) {
      repeated[index] |= seen[index] & bit
      seen[index] |= bit
    }
    return !!(repeated[index] & bit)
  }
  const page = db.prepare(
    'SELECT id,type,content FROM message WHERE id>? AND ts<? AND content IS NOT NULL ORDER BY id LIMIT 2000'
  )
  let id = 0
  for (;;) {
    check?.()
    const rows = page.all(id, cutoff)
    for (const row of rows) {
      id = Number(row.id)
      const body = messageBody(Number(row.type), String(row.content))
      candidate(withoutLinks(body), true)
      // Include Telegram captions after removal of generated media tags.
      if (body.startsWith('[')) candidate(withoutLinks(body.replace(/^\[[^\]]+\]\s*/, '')), true)
    }
    if (rows.length < 2000) break
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return candidate
}

// Replay a single private export in stable order, retaining state across SQLite pages.
export async function getPrivateAchievements(
  db: DatabaseAdapter,
  evidence: Evidence,
  year?: number,
  check?: () => void
): Promise<AchievementResult> {
  check?.()
  const members = db
    .prepare(
      `SELECT id,account_name,group_nickname FROM member
 WHERE platform_id<>'' AND (?=0 OR platform_id<>'SYSTEM') AND EXISTS
 (SELECT 1 FROM message WHERE sender_id=member.id AND type NOT IN (?,?)) ORDER BY id LIMIT 3`
    )
    .all(Number(evidence.events), MessageType.SYSTEM, MessageType.RECALL)
  const empty = { members: [], awards: [], incomplete: false }
  if (members.length !== 2) return empty
  const cutoff = Math.min(
    Math.floor(Date.now() / 1000) + 1,
    year === undefined ? Infinity : new Date(year + 1, 0, 1).getTime() / 1000
  )
  const last = Number(db.prepare('SELECT MAX(ts) AS t FROM message WHERE ts < ?').get(cutoff)?.t)
  if (!last) return empty
  const next = Number(
    db.prepare('SELECT MIN(ts) AS t FROM message WHERE ts >= ? AND ts <= ?').get(cutoff, Math.floor(Date.now() / 1000))
      ?.t
  )
  const book = new Ledger(
    evidence,
    localDay(next ? cutoff : last),
    year === undefined || evidence.gaps
      ? undefined
      : {
          startDay: dateKey(year, 1, 1),
          memberIds: members.map((m) => Number(m.id)),
        }
  )
  const repeated = await repeatedCandidates(db, cutoff, check)
  const stats = new Statistics(book),
    conversations = new Conversations(book),
    references = new References(book)
  const rows = db.prepare(`SELECT id,ts,sender_id,type,content,reply_to_message_id,
 CASE WHEN platform_message_id IS NOT NULL AND platform_message_id != ''
 AND EXISTS (SELECT 1 FROM message r WHERE r.reply_to_message_id=m.platform_message_id AND r.ts < ?)
 AND NOT EXISTS (SELECT 1 FROM message z WHERE z.platform_message_id=m.platform_message_id AND z.id<>m.id)
 THEN platform_message_id END AS platform_message_id
 FROM message m WHERE (ts,id)>(?,?) AND ts<? ORDER BY ts,id LIMIT 1000`)
  let ts = Number.MIN_SAFE_INTEGER,
    id = 0,
    first = 0,
    recalls = 0,
    actor = -1
  let segment: Msg[] = []
  const flush = (closed: boolean) => {
    if (!segment.length) return
    stats.segment(segment)
    conversations.process(segment, stats.days, stats.years, first, closed)
    references.process(segment, stats.years)
    segment = []
  }
  const pending: Msg[] = []
  const accept = (m: Msg) => {
    if (segment.length && m.t - segment[segment.length - 1].t > 1800) flush(true)
    first ||= m.day
    segment.push(m)
    m.first = !m.uncertain && !stats.days.has(m.day)
    m.repeated = !!m.text && repeated(m.text)
    stats.add(m, segment[0].id)
  }
  const acceptBatch = () => {
    const uncertain = pending.length > 1 && !evidence.ordered
    const mixed = uncertain && pending.some((m) => m.p !== pending[0].p)
    for (const m of pending) {
      m.uncertain = uncertain
      m.mixedSenders = mixed
      accept(m)
    }
    pending.length = 0
  }
  for (;;) {
    check?.()
    const batch = rows.all(cutoff, ts, id, cutoff) as unknown as Row[]
    for (const row of batch) {
      ts = row.ts
      id = row.id
      const p = members.findIndex((x) => x.id === row.sender_id)
      if (
        p < 0 ||
        row.type === MessageType.SYSTEM ||
        (row.type === MessageType.TEXT && isSystemMessageContent(row.content ?? ''))
      ) {
        recalls = 0
        continue
      }
      if (row.type === MessageType.RECALL) {
        if (evidence.events) {
          book.count('P052', localDay(ts), p, 100)
          recalls = actor === p ? recalls + 1 : 1
          actor = p
          if (recalls >= 3) book.win('H064', localDay(ts), p, 3)
        }
        continue
      }
      recalls = 0
      // Explicit outgoing labels can be followed by a note. Receipts are service events.
      if (row.type === MessageType.TRANSFER || row.type === MessageType.RED_PACKET || row.type === MessageType.POKE) {
        const label = row.content?.trim() ?? ''
        if (!evidence.events) continue
        if (
          row.type === MessageType.TRANSFER &&
          !/^(?:\[(?:轉帳|转账|transfer)\](?:\s|$)|(?:轉帳|转账|transfer)$)/i.test(label)
        )
          continue
        if (
          row.type === MessageType.RED_PACKET &&
          !/^(?:\[(?:微信)?(?:紅包|红包|red packet)\](?:\s|$)|(?:微信)?(?:紅包|红包|red packet)$)/i.test(label)
        )
          continue
        if (row.type === MessageType.POKE && !/^\[?(?:拍一拍|戳一戳|poke)\]?$/i.test(label)) continue
      }
      const m = normalize(row, p, evidence)
      if (!Number.isFinite(m.day)) {
        book.incomplete = true
        continue
      }
      if (pending.length && pending[0].t !== m.t) acceptBatch()
      pending.push(m)
    }
    if (batch.length < 1000) break
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  check?.()
  acceptBatch()
  flush(!!next && !!segment.length && next - segment[segment.length - 1].t > 1800)
  const years = Array.from(stats.years.values()),
    days = Array.from(stats.days.values())
  if (!years.length || [0, 1].some((p) => !years.some((y) => y.person[p].n('messages')))) return empty
  const end = years[years.length - 1]
  conversations.finishYear(end, first <= dateKey(end.y, 1, 1) && book.until > end.end)
  references.finish()
  stats.finish()
  localDates(book, stats.days)
  calendarRules(book, years, days, first)
  annualRules(book, years, first)
  check?.()
  return {
    members: members.map((x, i) => String(x.account_name || x.group_nickname || 'AB'[i])),
    awards: book.awards(),
    ...(book.moments && !book.incomplete && { moments: book.moments }),
    incomplete: book.incomplete || !!evidence.gaps,
    gaps: evidence.gaps,
  }
}
