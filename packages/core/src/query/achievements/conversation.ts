import { singleHomophone } from './resources'
import { MessageType as MT } from '@openchatlab/shared-types'
import {
  Counts,
  DAY,
  localDay,
  people,
  calendar,
  weekday,
  night,
  morning,
  meal,
  bye,
  hello,
  shower,
  simple,
  visual,
  picture,
  sticker,
  voice,
  units,
  addMonths,
  type Ledger,
  type Day,
  type Msg,
  type Year,
} from './model'
import { goodnight, language, regionalSegment } from './regional'

type Run = { p: number; n: number; len: number; text: boolean; voice: boolean; sticker: boolean; start: Msg; end: Msg }
function run(m: Msg): Run {
  return { p: m.p, n: 0, len: 0, text: true, voice: true, sticker: true, start: m, end: m }
}
function linkedHan(a: string, b: string) {
  const end = a.match(/(\p{Script=Han})[\p{P}\s]*$/u)?.[1]
  return !!end && b.match(/^[\p{P}\s]*(\p{Script=Han})/u)?.[1] === end
}
const questions = (m: Msg) => /^[?？]+$/.test(m.text)
const greet = (t: string) => hello(t) || morning(t) || night(t) || /^(hi|hello|安安|你好)$/.test(t)
const sharedTopics: [string, RegExp][] = [
  ['M156', /吃什么|吃什麼|吃啥|点外卖|點外賣|吃火锅|吃火鍋|吃烧烤|吃燒烤|吃宵夜|吃夜宵|去哪吃|吃拉面|吃拉麵/],
  ['M157', /开黑|開黑|打游戏|打遊戲|打排位|上号|上號|开一局|開一局|组队开|組隊開/],
  ['M158', /追剧|追劇|剧透|劇透|大结局|大結局|看了?第[一二三四五六七八九十百0-9]+集|这部剧|這部劇/],
]
export class Conversations {
  private recent?: Msg
  private lastByPerson: (Msg | undefined)[] = []
  private nextPresence = [0, 0]
  private lastGap = 0
  private prevDual = 0
  private prevPhoto = 0
  private firstDual = 0

  private openerPairs = new Map<string, number>()
  private states = new Counts()

  private letters: number[] = []
  private greetings: boolean[] = []
  private reunions: boolean[] = []
  private lastSame = new Map<string, Set<number>>()
  private fixed = new Map<string, { mask: number; days: number; last: number }>()
  private standard = new Map<string, Counts>()
  private phrases = new Map<string, Counts>()
  private echoes = new Map<string, Map<number, { sequence: string[]; end: number }[]>>()
  private long = new Map<string, Set<number>>()
  private pieces = new Set<string>()
  private dualLast = 0
  private interval = [0, 0]
  private phrasesYear = 0
  constructor(private book: Ledger) {}

  finishYear(y: Year, full: boolean) {
    if (full && !this.book.evidence.gaps) {
      for (const a of this.standard.values())
        if (a.total() >= 20 && a.n(a.winner()) >= 0.8 * a.total())
          this.book.win('M101', y.end, -1, a.n(a.winner()), y.y, [a.total(), a.n(a.winner())])
      for (const a of this.phrases.values())
        if (
          a.n('0') >= 20 &&
          a.n('1') >= 20 &&
          a.n('days') >= 10 &&
          Math.max(a.n('0'), a.n('1')) <= 0.6 * (a.n('0') + a.n('1'))
        )
          this.book.win('M032', y.end, -1, a.n('days'), y.y)
    }
    this.standard.clear()
    this.phrases.clear()
  }
  process(s: Msg[], days: Map<number, Day>, years: Map<number, Year>, first: number, closed: boolean) {
    if (!s.length) return
    const book = this.book,
      f = s[0],
      last = s[s.length - 1],
      p = f.p,
      q = 1 - p,
      d = f.day,
      end = last.day,
      span = last.t - f.t
    const date = calendar(d),
      year = years.get(date.getUTCFullYear())!,
      u = year.person[p]
    const firstDay = days.get(d)!,
      gap = this.lastGap && !book.evidence.gaps ? f.t - this.lastGap : 0,
      dual = s.some((m) => m.p === q)
    const sec = book.evidence.seconds
    const moments = book.moments
    if (
      sec &&
      moments &&
      gap > DAY &&
      dual &&
      moments.sync?.kind !== 'close' &&
      localDay(f.t - gap) >= moments.startDay
    ) {
      // First send per person, even if one sends multiple messages in the first second.
      const reply = s.find((m) => m.p !== p)!
      if (reply.t > f.t && reply.t - f.t <= 2)
        moments.sync = { kind: 'close', time: f.t, previous: f.t - gap, first: p, reply: reply.t }
    }
    // Explicit events in ChatLab exports may preserve sub-minute precision on individual rows.
    const timedEvent = (v: Msg) => sec || (book.evidence.events && v.t % 60 !== 0)
    const hit = (id: string, value = 1, who = -1) => book.win(id, end, who, value)
    const tally = (id: string, n: number, who = -1) => book.count(id, end, who, n, f.id)
    const prevDay = this.recent?.day
    this.lastGap = last.t
    if (!f.mixedSenders) {
      u.add('start')
      u.months[date.getUTCMonth()]++
      u.quarters[Math.floor(date.getUTCMonth() / 3)].add('start')
      book.count('P001', d, p, 100)
      book.count('P002', d, p, 500)
      if (gap > DAY) {
        book.count('P003', d, p, 30)
        book.count('P004', d, p, 100)
        u.add('ice')
      }
      if (gap > 30 * DAY) book.count('P005', d, p, 1)
      if (gap > 180 * DAY) book.count('P006', d, p, 1)
      if (gap >= 90 * DAY && this.firstDual) {
        if (!year.flags.has('reunion')) year.flags.set('reunion', d)
        if (dual) firstDay.flags.add('return')
      }
      if (gap >= 30 * DAY) {
        this.reunions.push(!greet(f.clean))
        if (this.reunions.slice(-5).filter(Boolean).length === 5) hit('M107', 5)
        firstDay.flags.add('afterBreak')
      }
      if (!f.uncertain && weekday(d) <= 5 && f.hour >= 17 && f.hour < 21 && /^(收工|放工)未呀?$/.test(f.clean))
        book.count('P195', d, p, 50)
      if (!f.uncertain && /^jom makan$/.test(f.clean)) book.count('P212', d, p, 50)
      if (!f.uncertain && /^đi cà phê( không| nhé)?$/.test(f.clean)) book.count('P229', d, p, 30)
    }
    if (f.mixedSenders) year.flags.add('ambiguousStart')
    if (dual) {
      firstDay.flags.add('reopen')
      year.flags.add('dualSegments')
      if (!f.uncertain && /^欸/.test(f.clean)) book.count('P234', d, p, 100)
      if (!f.uncertain && /^(好無聊|好无聊|悶到爆)$/.test(f.clean))
        book.count('P135', d, p, 20, f.id, 1, undefined, f.id)
      this.firstDual ||= d
      if (this.prevDual) {
        if (f.t - this.prevDual < 3600) this.interval[0]++
        if (f.t - this.prevDual > 365 * DAY) this.interval[1]++
        if (Math.min(...this.interval) >= 2) hit('C133')
      }
      this.prevDual = last.t
      if (this.states.add('dual') === 10 && d >= addMonths(this.firstDual, 120)) hit('C134', 10)
      if (!f.uncertain) {
        if (this.dualLast === p + 1) this.states.set('relay', 0)
        this.dualLast = p + 1
        if (this.states.add('relay') >= 10) hit('M041', 10)
        this.greetings.push(greet(f.clean))
        if (
          this.greetings.length >= 200 &&
          this.greetings.slice(0, 100).filter(Boolean).length >= 50 &&
          this.greetings.slice(-100).filter(Boolean).length <= 5
        )
          hit('M100')
        if (gap && prevDay !== undefined && d > addMonths(prevDay, 12))
          book.win('H015', d, -1, 1, undefined, undefined, f.id)
        if (picture(f) && picture(s.find((m) => m.p === q)!)) {
          if (this.prevPhoto && d - this.prevPhoto >= 30) hit('M043')
          this.prevPhoto ||= d
        }
        if (
          !s[1]?.uncertain &&
          f.repeated !== false &&
          s[1]?.repeated !== false &&
          s[1]?.p === q &&
          !simple(f.text) &&
          !simple(s[1].text)
        ) {
          const key = JSON.stringify([p, f.text, s[1].text])
          if (d - (this.openerPairs.get(key) ?? d) >= 30) hit('H035')
          if (!this.openerPairs.has(key)) this.openerPairs.set(key, d)
        }
      } else {
        this.dualLast = 0
        this.states.set('relay', 0)
      }
      if (closed && !last.mixedSenders) year.person[last.p].add('close')
      if (closed && !last.uncertain) {
        if (sticker(last)) tally('P233', 50, last.p)
        for (const m of s.slice(-2)) {
          const lang = goodnight.get(m.clean)
          if (lang && !m.uncertain) {
            book.collect('P208', end, m.p, 5, lang)
            book.collect('P231', end, m.p, 8, lang)
          }
        }
        const pen = s[s.length - 2]
        if (
          !pen.uncertain &&
          pen.p !== last.p &&
          goodnight.has(pen.clean) &&
          goodnight.has(last.clean) &&
          goodnight.get(pen.clean) !== goodnight.get(last.clean)
        )
          tally('M147', 30)
      }
    }
    const mandarin =
      s.some((x) => /普通話|普通话|國語|国语|[ㄅ-ㄩ]/.test(x.text)) &&
      !s.some((x) => /粵語|粤语|廣東話|广东话|唔|嘅/.test(x.text))
    const hasThai = s.some((m) => /\p{Script=Thai}/u.test(m.text))
    const seq = new Counts()
    const runs: Run[] = []
    const finalIndex = [-1, -1]
    const lastSeen = [-1, -1]
    s.forEach((v, i) => {
      finalIndex[v.p] = i
    })
    const num = [0, 0],
      lens = [0, 0],
      texts = [0, 0],
      single = [true, true],
      answered = new Set<string>()
    const late = [0, 0],
      hourly = new Map<number, number>(),
      byTime = new Counts()
    let alternate = 1,
      fight = 0,
      nightMask = 0,
      afterGoodnight = 0,
      night1 = 0,
      night2 = 0,
      saidBye = -1
    let fast = 0,
      stairs = 0,
      step = 0,
      prevFight = false
    const rolling: number[] = [0, 0]
    const chars = [0, 0],
      burstStart = [0, 0]
    const topics = new Map<string, number>()
    let topicDay = f.day
    let departures = 0,
      farewellAt = 0,
      resumed = 0
    let left = 0

    const laughRuns = [[], []] as number[][]
    const thaiSizes: number[] = []
    const event = (id: string, ok: boolean, n: number, m: Msg, person = -1) => {
      const v = ok ? seq.add(id) : 0
      if (!ok) seq.set(id, 0)
      return v === n ? book.win(id, m.day, person, v, undefined, undefined, m.id) : undefined
    }
    for (let i = 0; i < s.length; i++) {
      const m = s[i],
        a = m.uncertain || s[i - 1]?.uncertain ? undefined : s[i - 1],
        other = !!a && a.p !== m.p,
        p = m.p,
        q = 1 - p,
        t = m.clean,
        day = m.day
      const y = calendar(day).getUTCFullYear(),
        yr = years.get(y)!,
        z = yr.person[p]
      if (this.phrasesYear && this.phrasesYear !== y) {
        const before = years.get(this.phrasesYear)!
        this.finishYear(before, first <= Date.UTC(before.y, 0, 1) / 86400000 && book.until > before.end)
      }
      this.phrasesYear = y
      const count = (id: string, n: number, person = -1) => book.count(id, day, person, n, f.id, 1, undefined, m.id)
      const self = (id: string, n: number) => book.count(id, day, p, n, undefined, 1, undefined, m.id)
      const now = (id: string, value = 1, person = -1) => book.win(id, day, person, value, undefined, undefined, m.id)
      const before = this.recent
      if (before && !m.uncertain && !before.uncertain && before.p !== p) {
        const delta = m.t - before.t
        if (delta >= 27000 && delta <= 30600) book.count('M099', day, -1, 10, day)
        if (before.len >= 100 && m.len >= 100 && this.letters.at(-1) !== day) {
          this.letters.push(day)
          if (this.letters.length >= 5) now('M037', 5)
        } else this.letters = []
      }
      const own = this.lastByPerson[p]
      if (own && !m.uncertain && !own.uncertain) {
        if (own.hour < 22 && shower(own.clean) && day === own.day + 1) {
          const count = book.count('P140', day, p, 10, undefined, 1, undefined, own.id)
          if (count === 10 && book.moments && day >= book.moments.startDay)
            book.moments.shower ??= { person: p, said: own.t, returned: m.t }
        }
        if (m.t - own.t > DAY && /^(等我一下|等陣|等一等|brb)$/.test(own.clean)) now('H012', 1, p)
        if (m.t - own.t > 7 * DAY && /^(馬上回來|马上回来)$/.test(own.clean)) now('H013', 1, p)
        if (this.nextPresence[p] && m.t - this.nextPresence[p] >= 3600) self('P119', 10)
        this.nextPresence[p] = 0
      }
      this.lastByPerson[p] = m
      this.recent = m
      if (!simple(m.text) && m.text && m.repeated !== false) {
        const key = p + '/' + m.text
        const earlier = this.lastSame.get(key) ?? new Set<number>()
        const date = calendar(day)
        const prior = Date.UTC(y - 1, date.getUTCMonth(), date.getUTCDate()) / 86400000
        if (calendar(prior).getUTCDate() === date.getUTCDate() && earlier.has(prior)) now('H014', 1, p)
        earlier.add(day)
        this.lastSame.set(key, earlier)

        const freq = this.phrases.get(m.text) ?? new Counts()
        freq.add(String(p))
        if (freq.n('seg') !== f.id) {
          freq.set('seg', f.id)
          freq.add('days')
        }
        this.phrases.set(m.text, freq)
        if (m.len >= 8) {
          const set = this.long.get(m.text) ?? new Set()
          if (set.size < 5) set.add(f.id)
          this.long.set(m.text, set)
        }
      }
      num[p]++
      lens[p] += m.len
      if (m.len) texts[p]++
      if (m.len !== 1) single[p] = false
      if (m.hour >= 3 && m.hour < 5) late[p]++
      const slot = Math.floor((m.t - f.t) / 3600)
      hourly.set(slot, (hourly.get(slot) ?? 0) | (1 << p))
      if (m.minute >= 1410 || m.minute < 30)
        byTime.add((m.minute >= 1410 ? day + 1 : day) + '/' + (m.minute >= 1410 ? 'a' : 'b') + p)
      if (sec) {
        rolling[p]++
        while (m.t - s[left].t > 60) rolling[s[left++].p]--
        if (i - left + 1 > 30 && Math.min(...rolling) >= 5) now('C045', i - left + 1)
      }
      if (sec && m.len) {
        // Count non-overlapping bursts, never one pasted message as a burst.
        while (burstStart[p] < i && m.t - s[burstStart[p]].t > 60) {
          const out = s[burstStart[p]++]
          if (out.p === p) chars[p] -= out.len
        }
        chars[p] += m.len
        if (chars[p] > 200 && chars[p] > m.len) {
          self('P254', 30)
          chars[p] = 0
          burstStart[p] = i + 1
        }
      }
      if (day !== topicDay) {
        topics.clear()
        topicDay = day
      }
      if (dual && t && !m.url && !m.reply) {
        for (const [id, re] of sharedTopics) {
          if (!re.test(t)) continue
          const mask = (topics.get(id) ?? 0) | (1 << p)
          topics.set(id, mask)
          if (mask === 3) book.count(id, day, -1, 30, day, 1, undefined, m.id)
        }
      }
      if (m.uncertain) {
        departures = resumed = 0
      } else if (bye(t)) {
        if (!departures || resumed === 3) {
          if (!departures) farewellAt = m.t
          departures++
          resumed = 0
        }
      } else if (departures && t) {
        resumed |= 1 << p
        if (departures >= 3 && resumed === 3 && m.t - farewellAt >= 1800) {
          book.win('M155', day, -1, departures, undefined, [departures, Math.floor((m.t - farewellAt) / 60)], m.id)
          departures = resumed = 0
        }
      }
      if (hasThai && /^5{3,}\+*$/.test(t)) {
        self('P222', 100)
        const length = t.replace(/\+/g, '').length
        book.collect('P224', day, p, 10, String(length >= 10 ? 10 : Math.min(6, length)) + (t.endsWith('+') ? '+' : ''))
        if (/^5{20,}$/.test(t)) now('H088', t.length, p)
        z.laugh.add('5')
        if (!other || t.endsWith('+')) thaiSizes.length = 0
        if (!t.endsWith('+')) thaiSizes.push(t.length)
        if (other && thaiSizes.length >= 5 && thaiSizes.slice(-5).every((v, j, u) => !j || v > u[j - 1])) now('M141')
      } else thaiSizes.length = 0
      if (m.laugh) seq.add('laugh' + p)
      if (morning(t) || night(t)) seq.add((morning(t) ? 'am' : 'pm') + p)
      if (night(t)) nightMask |= 1 << p
      if (afterGoodnight) {
        if (m.t - afterGoodnight < 1800) night1 |= 1 << p
        else if (m.t - afterGoodnight < 3600) night2 |= 1 << p
        if (m.t - afterGoodnight > 3600 && night1 === 3 && night2 === 3) now('M023')
      } else if (nightMask === 3) afterGoodnight = m.t
      if (saidBye >= 0 && i - saidBye > 100 && lastSeen[q] > saidBye) {
        now('M024', i - saidBye)
        saidBye = -2
      }
      lastSeen[p] = i
      if (bye(t) && saidBye === -1) saidBye = i
      if (t === '最後一句' || t === '最后一句') seq.set('final' + p, num[p])
      if (seq.n('final' + p) && num[p] - seq.n('final' + p) >= 50) now('H009', 50, p)
      if (t === '睡了' && !seq.has('sleep' + p)) seq.set('sleep' + p, m.t)
      if (seq.has('sleep' + p) && m.t - seq.n('sleep' + p) > 3600) now('H010', 1, p)
      if (/^不聊了$/.test(t) && s.length - i > 100 && finalIndex[q] > i && finalIndex[p] > i) now('H011')
      if (t === 'otw' && seq.add('otw' + p) >= 3) now('H087', 3, p)
      if (!a || other) runs.push(run(m))
      const r = runs.at(-1)!
      r.n++
      r.len += m.len
      r.end = m
      r.text &&= !!m.len
      r.voice &&= voice(m)
      r.sticker &&= sticker(m)
      if (r.n >= 10) now('P020', r.n, p)
      if (r.n >= 30) now('P021', r.n, p)
      if (m.t - r.start.t > 1800) now('P031', r.n, p)
      if (r.n >= 4 && sec && m.t - s[i - 3].t <= 30 && s.slice(i - 3, i + 1).every((x) => x.len && x.len <= 6))
        count('P022', 50, p)
      if (
        r.n >= 8 &&
        m.len === 1 &&
        s.slice(i - 7, i + 1).every((x) => x.len === 1) &&
        new Set(s.slice(i - 7, i + 1).map((x) => x.text)).size >= 4
      )
        now('P124', 8, p)
      if (r.n >= 3 && m.len >= 50 && s.slice(i - 2, i).every((x) => /^(那個|那个|怎麼說呢|怎么说呢)$/.test(x.clean)))
        count('P125', 5, p)
      if (!a || other) seq.delete('asked')
      if (seq.get('asked') && /^(找到了|我找到了|搵到喇|found it)$/.test(t)) count('P129', 10, p)
      if (/[?？]$/.test(m.text)) seq.set('asked', 1)
      if (!a || other) seq.set('longText', 0)
      if (m.len >= 10 && !/\p{P}/u.test(m.text)) {
        if (seq.add('longText') === 100) now('P132', 100, p)
      } else seq.set('longText', 0)
      if (
        a &&
        r.n >= 3 &&
        sec &&
        i >= seq.n('triple') + 2 &&
        m.t - s[i - 2].t <= 30 &&
        m.text === a.text &&
        a.text === s[i - 2].text &&
        !simple(m.text)
      ) {
        self('P150', 10)
        seq.set('triple', i + 1)
      }
      if (
        a &&
        r.n >= 3 &&
        m.text.replaceAll('？', '?') === '???' &&
        a.text.replaceAll('？', '?') === '??' &&
        s[i - 2].text.replaceAll('？', '?') === '?'
      )
        now('H066', 3, p)
      if (r.n >= 10 && s.slice(i - 9, i + 1).every((x, j) => (j % 2 ? picture(x) : x.len > 0))) now('P070', 5, p)
      if (
        r.n >= 3 &&
        new Set(
          s
            .slice(i - 2, i + 1)
            .map((x) => language(x.clean))
            .filter(Boolean)
        ).size === 3
      )
        now('P207', 3, p)
      if (picture(m)) {
        seq.add('photos' + p)
        const total = seq.add('photos')
        if (total > 100 && seq.n('photos0') >= 10 && seq.n('photos1') >= 10) now('H024', total)
      } else {
        seq.delete('photos0')
        seq.delete('photos1')
        seq.delete('photos')
      }
      if (!a) {
        alternate = 1
        stairs = fast = fight = 0
        prevFight = false
        for (const key of seq.keys()) if (key.startsWith('M')) seq.delete(key)
        if (m.uncertain) laughRuns[0].length = laughRuns[1].length = thaiSizes.length = 0
        continue
      }
      const delta = m.t - a.t
      alternate = other ? alternate + 1 : 1
      if (alternate === 30) now('M010', 30)
      if (alternate === 100) now('M011', 100)
      if (!other) {
        if (delta >= 300) self('P108', 100)
        if (sticker(m) && a.kind === MT.TEXT && a.len && !a.url && a.minute === m.minute) self('P232', 100)
        if (sec && delta <= 10) {
          if (mandarin && m.len === 1 && a.len >= 10 && singleHomophone(a.text, m.text)) now('P123', 1, p)
          if (a.len >= 6 && a.len === m.len && a.text !== m.text) {
            const parts = units(a.text),
              next = units(m.text)
            if (parts.length === next.length && parts.filter((v, j) => v !== next[j]).length === 1) self('P121', 50)
          }
          if (a.len && /^\p{P}$/u.test(m.text)) self('P122', 50)
        }
      }
      if (other) {
        const d = days.get(day)!
        if (a.day === day) d.sameSegmentGap = Math.min(d.sameSegmentGap, delta)
        z.latency.add(String(delta))
        if (a.hour >= 9 && a.hour < 18) z.daytime.add(String(delta))
        if (a.hour >= 23 || a.hour < 3) z.nighttime.add(String(delta))
        if (runs.length === 2 && !f.uncertain) {
          year.person[p].firstReply.add(String(m.t - f.t))
          if (hello(f.clean) && m.t - f.t <= 60) this.nextPresence[q] = m.t
          if (sec && gap > DAY && m.t - f.t <= 2) now('M008')
          if (sec && gap >= 30 * DAY && m.t - f.t <= 10) now('P134', 1, p)
          if (timedEvent(f) && timedEvent(m) && gap >= 7 * DAY && f.kind === MT.POKE && m.t - f.t <= 10 && m.len)
            now('H051')
        }
        if (sec && delta <= 3) self('P011', 100)
        if (sec && delta <= 10) self('P012', 1000)
        if (delta >= 1440 && finalIndex[q] > i) count('P018', 30, p)
        if (m.text && a.text) {
          if (a.text === m.text && !simple(t)) {
            if (!a.reply && !m.reply && !a.url && !m.url) {
              self('P029', 100)
              z.add('echo')
            }
            if (sec && delta <= 10) {
              now('M001')
              book.count('M003', day, -1, 30)
              if (delta <= 3) now('M002')
              if (/[?？]$/.test(m.text)) now('M009')
              yr.flags.add('sync')
              if (d.flags.add('sync') === 1) yr.flags.add('syncDays')
            }
          }
          if (!simple(a.text) && a.repeated !== false) {
            const key = JSON.stringify([a.text, m.text])
            const key2 = q + '/' + a.text
            if (!answered.has(key2)) {
              const c = this.standard.get(key2) ?? new Counts()
              c.add(m.text)
              this.standard.set(key2, c)
              answered.add(key2)
            }
            if (m.repeated !== false) {
              const pair = this.fixed.get(key) ?? { mask: 0, last: -1, days: 0 }
              pair.mask |= 1 << p
              if (pair.last !== day) pair.days++
              pair.last = day
              this.fixed.set(key, pair)
              if (pair.days >= 10 && pair.mask === 3) now('M080', pair.days)
            }
          }
          if (
            a.len >= 4 &&
            m.len >= 4 &&
            Math.floor((a.len + m.len) / 2) === a.len &&
            this.long.get(a.text + m.text)?.size === 5
          ) {
            this.pieces.add(a.text + m.text)
            if (this.pieces.size >= 3) now('M076', 3)
          }
        }
        if (/^(真假|真的假的|真ㄉ假ㄉ)$/.test(t)) self('P164', 100)
        if (/^(推|推推|大推)$/.test(t)) self('P169', 100)
        if (t === 'can') count('P199', 100, p)
        if ((picture(a) || a.kind === MT.VIDEO) && /^(bo ?jio)$/.test(t)) self('P213', 20)
        if (/^(拍謝|歹勢|paiseh)啦?$/.test(t)) self('P235', 30)
        if (/^蛤+[?？]*$/.test(m.text)) self('P236', 100)
        if (/^(好好好?|嗯嗯|對對對|对对对|行行)$/.test(t)) self('P239', 300)
        if (/^(剛看到|刚看到|啱啱先睇到)/.test(t)) self('P136', 50)
        if (a.len >= 500 && m.len >= 500) now('M038')
        if (a.laugh && m.laugh && a.laugh !== m.laugh) {
          book.count('M146', day, -1, 100)
          if (a.laugh === '哈' && m.laugh === 'wk') book.count('M143', day, -1, 50)
        }
        if (m.len >= 300 && /[?？]$/.test(a.text)) {
          const length = a.len - (a.text.match(/[?？]/g)?.length ?? 0)
          if (length >= 1 && length <= 3) now('M112', m.len)
        }
        if (sticker(a) && runs[runs.length - 2].n === 1 && m.len >= 20) book.count('M113', day, -1, 50)
        if (sec && delta <= 60 && picture(m) && /^(有圖嗎|求圖|有图吗|求图)$/.test(a.clean))
          book.count('M124', day, -1, 20)
        if (sec && delta <= 10 && a.clean === 'can or not' && t === 'can') book.count('M134', day, -1, 30)
        if (
          ((a.hour >= 11 && a.hour < 14) || (a.hour >= 17 && a.hour < 20)) &&
          meal(a.clean) &&
          delta <= 300 &&
          /^(隨便|随便|看你|都可以|唔知|anything|up to you)$/.test(t)
        )
          count('M149', 20)
        if (delta <= 600 && ((morning(a.clean) && night(t)) || (night(a.clean) && morning(t)))) count('M150', 10)
        if (a.clean === '到咗未' && /^到咗喇?$/.test(t)) count('M151', 30)
        if (
          (a.hour >= 22 || a.hour < 3) &&
          (picture(a) || /宵夜|夜宵|jom supper/.test(a.clean)) &&
          delta <= 180 &&
          /^(好餓|好饿|肚餓|hungry)$/.test(t)
        )
          book.count('M152', day, -1, 10, a.day - Number(a.hour < 3))
        if (hello(a.clean) && /^(不在|唔喺度)$/.test(t)) now('H071')
        if (a.len >= 1000 && /^[嗯哦好]$/.test(m.text)) now('H074')
        if (questions(m) && m.len >= 3) count('H075', 30)
        const laughs = laughRuns[p]
        if (/^哈+$/.test(m.text)) {
          laughs.push(m.len)
          if (laughs.length >= 3 && laughs.at(-3)! > laughs.at(-2)! && laughs.at(-2)! > m.len && m.len === 1)
            now('H065', 3, p)
        } else laughs.length = 0
        if (
          m.emoji.length === m.len &&
          a.emoji.length === a.len &&
          new Set(a.emoji).size >= 3 &&
          a.text !== m.text &&
          a.emoji.slice().reverse().join('') === m.emoji.join('')
        )
          now('M052')
      }
      if (other) fast = sec && delta <= 10 ? fast + 1 : 0
      if (fast === 20) now('M015', 20)
      const diff = m.len - a.len
      stairs = other && a.len && m.len && Math.abs(diff) === 1 ? (step === diff ? stairs + 1 : 1) : 0
      step = diff
      if (stairs === 5) now('M098', 6)
      if (other && visual(a) && visual(m)) {
        fight++
        if (fight === 2 && !prevFight) {
          book.count('P042', day, -1, 100, undefined, 1, undefined, m.id)
          yr.flags.add('fight')
          prevFight = true
        }
      } else {
        fight = 0
        prevFight = false
      }
      const relay = event('M016', other && sticker(m) && sticker(a), 20, m)
      if (relay && book.moments && !book.moments.stickers && s[i - 20].day >= book.moments.startDay) {
        // The award counts switches. Continue to the actual end before counting stickers.
        let last = i
        while (last + 1 < s.length) {
          const next = s[last + 1]
          if (next.uncertain || next.p === s[last].p || !sticker(next)) break
          last++
        }
        const start = s[i - 20]
        book.moments.stickers = {
          first: start.p,
          startTs: start.t,
          endTs: s[last].t,
          count: last - i + 21,
          medal: relay.messageId === m.id,
        }
      }
      event('M017', other && voice(m) && voice(a), 20, m)
      event('M049', other && a.len >= 2 && m.len >= 2 && linkedHan(a.text, m.text), 4, m)
      event('M050', other && /[?？]$/.test(m.text) && /[?？]$/.test(a.text), 5, m)
      event('M087', other && !!m.laugh && a.laugh === m.laugh && m.size > a.size, 4, m)
      event('M088', other && /^(然後呢|然後咧|然后呢|還有呢|还有呢)$/.test(t), 4, m)
      event('M116', other && questions(m) && questions(a) && m.len > a.len, 3, m)
      event('M135', other && t !== a.clean && /^(can|cannot)$/.test(t) && /^(can|cannot)$/.test(a.clean), 3, m)
      event('M137', other && /\blah$/.test(t) && /\blah$/.test(a.clean), 9, m)
      event('M142', other && m.laugh === 'wk' && a.laugh === 'wk', 4, m)
      if (
        alternate >= 10 &&
        m.len >= 4 &&
        m.len === a.len &&
        s.slice(i - 9, i + 1).every((x) => x.len === m.len) &&
        new Set(s.slice(i - 9, i + 1).map((x) => x.text)).size === 10
      )
        now('M051', 10)
      if (
        sec &&
        i >= 2 &&
        alternate >= 3 &&
        t === '1' &&
        a.clean === '2' &&
        s[i - 2].clean === '3' &&
        delta === 1 &&
        a.t - s[i - 2].t === 1
      )
        now('H034')
      if (
        m.kind === MT.POKE &&
        alternate >= 4 &&
        m.t - s[i - 3].t <= 60 &&
        s.slice(i - 3, i + 1).every((x) => x.kind === MT.POKE && timedEvent(x))
      )
        now('M070', 4)
    }
    const later = regionalSegment(book, s, closed)
    if (later) {
      for (const p of people) if (later & (1 << p)) this.states.add('later' + p)
      const total = this.states.add('later')
      if (total >= 20 && people.every((p) => this.states.n('later' + p) >= 5)) hit('M110', total)
    }
    if (!dual) return
    const swaps = runs.filter((r, j) => j && !r.start.uncertain && !runs[j - 1].end.uncertain).length
    if (swaps >= 50) hit('M082', swaps)
    if (swaps >= 100) hit('M081', swaps)
    if (Math.min(...num) >= 10) {
      if (s.length > 200) hit('C104', s.length)
      if (s.length > 500) hit('C105', s.length)
    }
    if (
      Math.min(...texts) >= 20 &&
      Math.max(lens[0] / texts[0], lens[1] / texts[1]) >= 20 * Math.min(lens[0] / texts[0], lens[1] / texts[1])
    )
      hit('M092')
    if (Math.min(...lens) >= 300) {
      year.flags.add('letters')
      if (year.flags.add('letter' + date.getUTCMonth()) === 1) year.flags.add('letterMonths')
      if (prevDay !== undefined && d >= addMonths(prevDay, 6)) hit('M106')
    }
    if (seq.n('laugh0') && seq.n('laugh1')) tally('M019', 100)
    if (!f.uncertain && f.len && f.len <= 5 && s.length > 500 && num[p] >= 11 && num[q] >= 10)
      book.win('H062', end, -1, s.length - 1, undefined, [f.len, span])
    if (Math.min(...late) >= 10 && late[0] + late[1] > 100) hit('H061', late[0] + late[1])
    const continuous = Array.from({ length: Math.floor(span / 3600) }, (_, i) => hourly.get(i)).every((x) => x === 3)
    if (continuous && closed) {
      if (span > 3600) hit('C041', span)
      if (span > 10800) hit('C042', span)
      if (span > 21600) hit('C043', span)
      if (span > 28800) hit('C044', span)
      if (
        f.hour < 3 &&
        last.hour >= 6 &&
        people.every((p) => s.some((x) => x.hour < 3 && x.p === p) && s.some((x) => x.hour >= 6 && x.p === p))
      )
        hit('M025')
      for (const p of people) if (span >= 3600 && single[p] && num[p] >= 20 && num[1 - p] >= 10) hit('H025', num[p], p)
    }
    for (let day = d + 1; day <= end; day++) {
      const a = byTime.n(day + '/a0'),
        b = byTime.n(day + '/a1'),
        x = byTime.n(day + '/b0'),
        y = byTime.n(day + '/b1')
      if (
        (d < day - 1 || f.minute <= 1410) &&
        (day < end || last.minute >= 30) &&
        Math.min(a, b, x, y) > 0 &&
        x + y >= Math.max(100, 2 * (a + b))
      )
        hit('M118', x + y)
    }
    let valid = 0,
      offset = 0
    const sequence = runs.map((r) => {
      const messages = s.slice(offset, offset + r.n)
      offset += r.n
      return r.text && messages.every((m) => m.repeated !== false && !m.uncertain)
        ? JSON.stringify([r.p, ...messages.map((m) => m.text)])
        : ''
    })
    for (const [j, r] of runs.entries()) {
      valid = r.start.uncertain ? 0 : valid + 1
      if (!valid) continue
      const y = years.get(calendar(r.start.day).getUTCFullYear())!.person[r.p]
      y.add('runs')
      y.add('dualCount', r.n)
      if (valid >= 6 && r.n >= 2 && (closed || j < runs.length - 1) && !runs[j + 1]?.start.uncertain) {
        const rs = runs.slice(j - 5, j + 1)
        if (rs.every((x, k) => x.n >= 2 && (k % 2 || x.n === rs[k + 1].n)))
          book.win(
            'M095',
            end,
            -1,
            1,
            undefined,
            rs.map((x) => x.n)
          )
      }
      if (valid >= 10) {
        const rs = runs.slice(j - 9, j + 1)
        if (people.some((p) => rs.every((x) => (x.p === p ? x.voice : x.text)))) hit('M089')
        if (people.some((p) => rs.every((x) => (x.p === p ? x.sticker : x.text)))) hit('M090')
      }
      if (
        valid >= 20 &&
        r.len <= 3 &&
        runs.slice(j - 19, j + 1).every((x, k) => x.text && (k % 2 ? x.len <= 3 : x.len >= 50))
      )
        hit('M091')
      if (valid >= 3 && !runs[j + 1]?.start.uncertain) {
        const triple = sequence.slice(j - 2, j + 1)
        if (!triple.every(Boolean)) continue
        const key = JSON.stringify(triple)
        const dates = this.echoes.get(key) ?? new Map<number, { sequence: string[]; end: number }[]>()
        this.echoes.set(key, dates)
        const day = r.end.day
        const samples = dates.get(day) ?? []
        dates.set(day, samples)
        samples.push({ sequence, end: j })
        if (dates.size < 5) continue
        // Extend only repeated triples and count each calendar date once.
        const lengths: number[] = []
        for (const [otherDay, previous] of dates) {
          if (otherDay === day) continue
          let longest = 3
          for (const item of previous) {
            let n = 3
            while (n <= j && n <= item.end && sequence[j - n] && sequence[j - n] === item.sequence[item.end - n]) n++
            longest = Math.max(longest, n)
          }
          lengths.push(longest)
        }
        const length = lengths.sort((a, b) => b - a)[3]
        book.win('M085', day, -1, length, undefined, [length, 1 + lengths.filter((v) => v >= length).length])
      }
    }
  }
}
