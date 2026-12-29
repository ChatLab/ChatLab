import { isMediaPlaceholderContent } from '../../nlp/text-utils'
import { MessageType } from '@openchatlab/shared-types'

export interface Achievement {
  id: string
  person: number // -1 means shared
  day: number // local calendar day, counted from 1970-01-01
  value: number
  messageId?: number
  occurrences?: number
  initial?: number
  detail?: number[]
  missing?: string
  year?: number
}
// Evidence for a private recap only. People use the same indices as awards.
export interface AnnualMoments {
  startDay: number
  memberIds: number[]
  stickers?: { first: number; startTs: number; endTs: number; count: number; medal: boolean }
  replies?: { kind: 'batch' | 'chain'; person: number; edges: [number, number][]; medal: boolean }
  link?: { first: number; sent: number; returned: number }
  shower?: { person: number; said: number; returned: number }
  newYear?:
    | { kind: 'midnight'; medal: boolean }
    | { kind: 'windows'; before: number[]; after: number[]; medal: boolean }
  sync?:
    | { kind: 'same'; time: number; count: number }
    | { kind: 'close'; time: number; previous: number; first: number; reply: number }
}
export interface AchievementResult {
  moments?: AnnualMoments
  members: string[]
  awards: Achievement[]
  incomplete: boolean
  gaps?: boolean
}
export interface Evidence {
  seconds: boolean
  telegram: boolean
  whatsapp: boolean
  ordered?: boolean
  gaps?: boolean
  events: boolean
}
export interface Row {
  id: number
  ts: number
  sender_id: number
  type: MessageType
  content: string | null
  platform_message_id: string | null
  reply_to_message_id: string | null
}
export const DAY = 86400
export const people = [0, 1] as const
export const calendar = (day: number) => new Date(day * 86400000)
export const dateKey = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 86400000
export const weekday = (day: number) => ((day + 3) % 7) + 1
export const week = (day: number) => day - weekday(day) + 1
export function localDay(ts: number) {
  const date = new Date(ts * 1000)
  return dateKey(date.getFullYear(), date.getMonth() + 1, date.getDate())
}
export function addMonths(day: number, count: number) {
  const d = calendar(day)
  return Math.min(
    dateKey(d.getUTCFullYear(), d.getUTCMonth() + 1 + count, d.getUTCDate()),
    dateKey(d.getUTCFullYear(), d.getUTCMonth() + 2 + count, 0)
  )
}

export class Counts extends Map<string, number> {
  n(k: string) {
    return this.get(k) ?? 0
  }
  add(k: string, x = 1) {
    const v = this.n(k) + x
    this.set(k, v)
    return v
  }
  top(k = 1) {
    const a = Array.from(this).sort((a, b) => b[1] - a[1])
    if (a.length < k || a[k]?.[1] === a[k - 1][1]) return []
    return a.slice(0, k).map((x) => x[0])
  }
  winner() {
    return this.top()[0] ?? ''
  }
  total() {
    let n = 0
    for (const x of this.values()) n += x
    return n
  }
  median() {
    const total = this.total()
    if (!total) return NaN
    let pos = 0,
      left = 0
    for (const [key, count] of Array.from(this).sort(([a], [b]) => Number(a) - Number(b))) {
      pos += count
      if (pos * 2 === total) left = Number(key)
      if (pos * 2 > total) return (pos - count) * 2 === total ? (left + Number(key)) / 2 : Number(key)
    }
    return NaN
  }
}
// Missing rows cannot undo these positive counts or already observed two-way dates.
function isLowerBound(id: string) {
  const n = Number(id.slice(1))
  if (id.startsWith('C'))
    return (
      n <= 40 ||
      (n >= 47 && n <= 54) ||
      (n >= 58 && n <= 62) ||
      (n >= 108 && n <= 110) ||
      (n >= 113 && n <= 116) ||
      n === 143 ||
      (n >= 163 && n <= 166)
    )
  if (id.startsWith('P') && n >= 243 && n <= 255) return true
  return ['P019', 'P023', 'P024', 'P025', 'P043', 'P045', 'P050', 'P053', 'P113', 'P114', 'M033', 'M086'].includes(id)
}
export class Ledger {
  private hits = new Map<string, Achievement>()
  private counts = new Counts()
  private stamps = new Map<string, number | string>()
  private collections = new Map<string, Set<string | number>>()
  incomplete = false
  constructor(
    readonly evidence: Evidence,
    readonly until: number,
    readonly moments?: AnnualMoments
  ) {}
  awards() {
    // A known import loss invalidates absence, ordering and exact rankings.
    const results = Array.from(this.hits.values()).sort((a, b) => b.day - a.day || a.id.localeCompare(b.id))
    if (!this.evidence.gaps) return results
    return results.filter((a) => !a.year && isLowerBound(a.id))
  }
  win(id: string, day: number, person = -1, value = 1, year?: number, detail?: number[], messageId?: number) {
    const key = id + '/' + person + '/' + (year ?? '')
    const old = this.hits.get(key)
    if (!old || day < old.day) {
      const hit: Achievement = { id, day, person, value, year, detail }
      if (messageId !== undefined) hit.messageId = messageId
      this.hits.set(key, hit)
      return hit
    }
    if (value > old.value) {
      old.initial ??= old.value
      old.value = value
      if (id === 'M085') old.detail = detail
    } else if (id === 'M085' && value === old.value && detail && detail[1] > (old.detail?.[1] ?? 0)) {
      old.detail = detail
    }
    return old
  }
  missing(id: string, day: number, value: number, slot: string) {
    const key = id + '/-1/'
    if (!this.hits.has(key)) this.hits.set(key, { id, day, person: -1, value, missing: slot })
  }
  count(
    id: string,
    day: number,
    person: number,
    goal: number,
    stamp?: number | string,
    delta = 1,
    detail?: number[],
    messageId?: number
  ) {
    const key = id + '/' + person
    if (stamp !== undefined) {
      if (this.stamps.get(key) === stamp) return
      this.stamps.set(key, stamp)
    }
    const v = this.counts.add(key, delta)
    if (v >= goal) {
      const hit = this.win(id, day, person, v, undefined, detail, messageId)
      if (delta === 1) hit.occurrences = v
    }
    return v
  }
  collect(id: string, day: number, person: number, goal: number, item: string | number) {
    const key = id + '/' + person
    let s = this.collections.get(key)
    if (!s) this.collections.set(key, (s = new Set()))
    if (s.size >= goal) return
    s.add(item)
    if (s.size === goal) this.win(id, day, person, goal)
  }
}
export class Day {
  n = [0, 0]
  chars = [0, 0]
  hours = [0, 0]
  images = [0, 0]
  early = [0, 0]
  seven = [0, 0]
  firstSeven = -1
  earlyFirst = -1
  last = -1
  late = -1
  lastMinute = -1
  firstMinute = -1
  turns = 0
  shortest = Infinity
  sameSegmentGap = Infinity
  emojiOnly = true
  visualOnly = true
  voiceOnly = true
  noonOnly = true
  start = [0, 0]
  end = [0, 0]
  quick = 0
  links = [0, 0]
  greeting = -1
  night = -1
  flags = new Counts()
  constructor(readonly day: number) {}
  get total() {
    return this.n[0] + this.n[1]
  }
  get dual() {
    return this.n[0] > 0 && this.n[1] > 0
  }
}
export class Period extends Counts {
  lengths = new Counts()
  words = new Counts()
  laugh = new Counts()
  emoji = new Counts()
  types = new Set<number>()
  goodnight = new Counts()
}
export class PersonYear extends Period {
  latency = new Counts()
  firstReply = new Counts()
  daytime = new Counts()
  nighttime = new Counts()
  months = Array<number>(12).fill(0)
  quarters = Array.from({ length: 4 }, () => new Period())
  sweets = new Counts()
  drinks = new Counts()
  coffee = new Counts()
  tails = new Counts()
  asian = new Counts()
  bop = new Counts()
  songs = new Set<string>()
  referenced = new Set<string>()
}
export class Year {
  person = [new PersonYear(), new PersonYear()]
  days: Day[] = []
  first = ''
  last = ''
  types = new Counts()
  flags = new Counts()
  constructor(readonly y: number) {}
  get end() {
    return dateKey(this.y, 12, 31)
  }
}
export interface Msg {
  words?: Set<string>
  uncertain?: boolean
  mixedSenders?: boolean
  repeated?: boolean
  links: { url: string; track: string }[]
  first?: boolean
  key?: string
  file?: string
  singleUrl?: boolean
  id: number
  t: number
  day: number
  hour: number
  minute: number
  sec: number
  p: number
  kind: MessageType
  text: string
  clean: string
  len: number
  emoji: string[]
  laugh: string
  size: number
  url: string
  reply: string
}
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })
export const emojiPattern = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u
export function units(t: string) {
  return Array.from(graphemes.segment(t), (x) => x.segment)
}
export const simple = (t: string) =>
  t.length < 2 ||
  /^(?:ok|好的|哈哈|謝謝|谢谢|早安|晚安|嗯嗯|yes|no|好呀|好啦|好啊|在嗎|在吗)$/iu.test(t) ||
  /^(.)\1*$/u.test(t)
export const morning = (t: string) => /^(早安|早晨|早上好|good morning|morning)$/u.test(t)
export const night = (t: string) => /^(晚安|晚安啦|早唞|good night|goodnight|gn)$/u.test(t)
export const bye = (t: string) => night(t) || /^(拜拜|再見|再见|先走啦|睡了|bye)$/.test(t)
export const shower = (t: string) => /^(我?去洗澡|去沖涼|去冲凉)$/.test(t)
export const meal = (t: string) => /^(吃什麼|吃什么|食咩|食乜好|makan what)$/.test(t)
export const hello = (t: string) => /^(在嗎|在吗|在不在|喺唔喺度)$/.test(t)
export const picture = (m: Msg) => m.kind === MessageType.IMAGE
export const sticker = (m: Msg) => m.kind === MessageType.EMOJI
export const voice = (m: Msg) => m.kind === MessageType.VOICE
export const visual = (m: Msg) => picture(m) || sticker(m)
// Only a structured reply can carry a ChatLab quotation trailer.
export function messageBody(type: MessageType, content: string | null) {
  const raw = (content ?? '').trim()
  if (type !== MessageType.REPLY || !raw.endsWith(']')) return raw
  const marker = raw.indexOf('[引用 ')
  return marker < 0 ? raw : raw.slice(0, marker).trimEnd()
}
const urlPattern = /https?:\/\/[^\s<>"，。！？]+/gi
export function withoutLinks(body: string) {
  return body.replace(urlPattern, '').trim().normalize('NFC')
}
function songId(u: URL) {
  if (u.hostname === 'open.spotify.com')
    return u.pathname.match(/^\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{22})\/?$/)?.[1]
  if (u.hostname !== 'music.apple.com') return
  const match = u.pathname.match(/^\/(?:[a-z]{2}\/)?(album|song)\/(?:[^/]+\/)?(\d+)\/?$/)
  if (!match) return
  const id = match[1] === 'song' ? match[2] : u.searchParams.get('i')
  return id && /^\d+$/.test(id) ? id : undefined
}
export function normalizePhrase(text: string) {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?。～~…]+$/u, '')
    .toLowerCase()
}

export function normalize(row: Row, p: number, e: Evidence): Msg {
  const t = row.ts,
    day = localDay(t),
    date = new Date(t * 1000),
    hour = date.getHours(),
    minute = hour * 60 + date.getMinutes()
  const raw = messageBody(row.type, row.content)
  let kind = row.type
  if (e.whatsapp && kind === MessageType.IMAGE && !/^(圖片已略去|image omitted)$/i.test(raw)) kind = MessageType.OTHER
  if (e.telegram && kind === MessageType.IMAGE && !raw.startsWith('[photo]'))
    kind = /^\[sticker[ \]]/.test(raw) ? MessageType.EMOJI : MessageType.OTHER
  const body =
    kind === MessageType.TEXT || kind === MessageType.REPLY
      ? raw
      : e.telegram && kind !== MessageType.OTHER
        ? raw.replace(/^\[[^\]]+\]\s*/, '')
        : ''
  const links: Msg['links'] = []
  const text = isMediaPlaceholderContent(body) ? '' : withoutLinks(body)
  for (const match of raw.matchAll(urlPattern)) {
    try {
      const u = new URL(match[0].replace(/[.,;!?]+$/, ''))
      for (const k of [...u.searchParams.keys()]) if (/^(utm_.*|fbclid|gclid)$/i.test(k)) u.searchParams.delete(k)
      const song = songId(u)
      if (!links.some((x) => x.url === u.href)) links.push({ url: u.href, track: song ? u.hostname + '/' + song : '' })
    } catch {
      /* A malformed URL provides no evidence. */
    }
  }
  const url = links[0]?.url ?? ''
  const clean = normalizePhrase(text)
  const compact = text.replace(/\s/g, '')
  const complex = /\u200d|\uFE0F|\p{M}|\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{10000}-\u{10FFFF}]/u.test(
    compact
  )
  const parts = complex ? units(compact) : []
  const emoji = complex ? parts.filter((c) => emojiPattern.test(c)) : []
  const laugh =
    /^(哈|ha|he|wk|😂|🤣)\1+$/u.exec(clean)?.[1] || (/^xd+$/.test(clean) ? 'xd' : /^[😂🤣]$/u.test(clean) ? clean : '')
  return {
    key: row.platform_message_id || undefined,
    singleUrl: !!url && /^https?:\/\/\S+$/i.test(raw),
    file: kind === MessageType.FILE && e.events && !raw.includes('/') ? raw : undefined,
    id: row.id,
    t,
    day,
    hour,
    minute,
    sec: minute * 60 + date.getSeconds(),
    p,
    kind,
    text,
    clean,
    len: complex ? parts.length : compact.length,
    emoji,
    laugh,
    size: laugh === 'xd' ? clean.length - 1 : clean.length / (laugh.length || 1),
    url,
    links,
    reply: row.reply_to_message_id ?? '',
  }
}
