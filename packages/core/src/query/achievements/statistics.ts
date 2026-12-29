import { MessageType as MT } from '@openchatlab/shared-types'
import {
  Counts,
  Day,
  Year,
  Ledger,
  type Msg,
  calendar,
  dateKey,
  picture,
  sticker,
  voice,
  visual,
  simple,
  meal,
  morning,
  night,
  weekday,
  addMonths,
} from './model'
import { Regional, goodnight } from './regional'

const tokens = new Intl.Segmenter('zh-Hant', { granularity: 'word' })
const stop = new Set(
  '我們 我们 你們 你们 他們 他们 真的 可以 這個 这个 那個 那个 就是 知道 還是 还是 有沒有 沒有 没有 哈哈 好的 什么 什麼 的 是 在 我 你 the for you and are that this with from have what will they was just not but'.split(
    ' '
  )
)
function words(text: string) {
  const out = new Set<string>()
  for (const v of tokens.segment(text))
    if (
      v.isWordLike &&
      v.segment.length >= 2 &&
      v.segment.length <= 40 &&
      !stop.has(v.segment) &&
      !simple(v.segment) &&
      /\p{L}/u.test(v.segment)
    )
      out.add(v.segment)
  return out
}
// Match the whole normalized reply. Quoting a catchphrase inside a sentence does not count.
export const replyAwards: [string, number, RegExp][] = [
  ['P243', 50, /^好{3,}$/],
  ['P244', 50, /^啊?(?:对{3,}|對{3,})$/],
  ['P245', 30, /^(?:我|真的|我真的)?(?:绷不住了?|繃不住了?|没绷住|沒繃住)$/],
  ['P246', 50, /^(?:我)?(?:真的?|真是)?服了(?:你了?)?$/],
  ['P247', 30, /^(?:太|真|好|真的很)?(?:離譜|离谱)了?$/],
  ['P248', 30, /^(?:真的假的|真嘟假嘟|尊嘟假嘟)$/],
  ['P249', 30, /^(?:家人们|家人們)?[谁誰]懂啊?$/],
  ['P250', 30, /^(这合理吗|這合理嗎|这正常吗|這正常嗎)$/],
  ['P251', 30, /^(小问题|小問題|问题不大|問題不大|不慌)$/],
  ['P252', 30, /^(啥|什么|什麼)$/],
]
const personal: [string, number, RegExp][] = [
  ['P027', 1000, /[?？]/],
  ['P028', 1000, /[!！]/],
  ['P032', 1000, /哈哈/],
  ['P033', 1, /哈{20}/],
  ['P034', 100, /呜呜|嗚嗚|😭|😢/u],
  ['P037', 100, /謝謝|谢谢|多謝|多谢|唔該|\bthank(s| you)\b/i],
  ['P038', 100, /你好厲害|你好厉害|你真棒|你好叻/],
  ['P039', 100, /🤔|讓我想想|让我想想/u],
  ['P040', 100, /笑死|笑到不行|笑到肚痛/],
  ['P057', 100, /早點睡|早点睡|快睡|早啲瞓/],
  ['P076', 100, /\([^()\n]*\S[^()\n]*\)|（[^（）\n]*\S[^（）\n]*）/],
  ['P111', 500, /[~～]/],
  ['P112', 500, /…|\.{3}/],
  ['P144', 100, /抱抱|攬攬|🤗|🫂/u],
  ['H076', 1, /啊{15}/],
  ['H089', 1, /(wk){20}/i],
]
const holidays = [
  /新年快樂|新年快乐|happy new year/,
  /聖誕快樂|圣诞快乐|merry christmas/,
  /中秋快樂|中秋快乐/,
  /端午安康|端午快樂|端午快乐/,
  /元宵快樂|元宵快乐/,
  /情人節快樂|情人节快乐/,
  /selamat hari raya/,
  /happy deepavali/,
  /春節快樂|春节快乐|恭喜發財|恭喜发财/,
  /萬聖節快樂|万圣节快乐/,
]
const seconds = new Map([
  [60284, 'H004'],
  [0, 'H005'],
  [11655, 'H079'],
  [5025, 'H080'],
  [45296, 'H080'],
  [86399, 'H083'],
])
const kindGoals = new Map<number, [string, number]>([
  [MT.IMAGE, ['P043', 1000]],
  [MT.VIDEO, ['P044', 100]],
  [MT.VOICE, ['P046', 500]],
  [MT.FILE, ['P048', 100]],
  [MT.LOCATION, ['P050', 30]],
  [MT.RED_PACKET, ['P051', 50]],
  [MT.POKE, ['P110', 100]],
  [MT.TRANSFER, ['P115', 50]],
])
export class Statistics {
  days = new Map<number, Day>()
  years = new Map<number, Year>()
  private totals = new Counts()
  private regional = new Regional()
  private minutes = new Set<number>()
  private dates = new Set<string>()
  private laughs = new Set<string>()
  private prev?: Msg
  private first?: Msg
  private future = new Map<number, number>()
  private anniversaries = new Set<number>()
  private vocabulary = new Map<string, number[]>()
  private repeated = new Counts()
  private dualDates: number[] = []
  private wordDates = new Map<string, number[]>()
  private firstNight?: number
  private dailyMinutes = new Map<number, [number, number]>()
  private kinds = new Counts()
  private rare = new Counts()
  private candidates = new Map<string, number>()
  private firstDual = 0
  private rareDates: { day: number; eligible: string[] }[] = []
  private dualDays = 0
  private dark = new Map<string, { day: number; dual: number }>()
  constructor(private book: Ledger) {}
  private collectLaugh(day: number) {
    for (const [i, n] of [2, 4, 6, 8].entries()) if (this.laughs.size >= n) this.book.win('C' + (163 + i), day, -1, n)
  }
  segment(s: Msg[]) {
    const f = s[0],
      last = s.at(-1)!
    const dual = s.some((v) => v.p !== f.p)
    if (!dual && !this.firstDual) return
    if (s.some((x) => /\p{Script=Thai}/u.test(x.text)) && s.some((x) => /^5{3,}\+*$/.test(x.clean))) {
      this.laughs.add('555')
      for (const p of [0, 1]) if (s.some((x) => x.p === p && /^5{3,}\+*$/.test(x.clean))) this.totals.add('laugh' + p)
      if (this.totals.n('laugh0') && this.totals.n('laugh1')) this.collectLaugh(last.day)
    }
    if (dual) for (const [i, n] of [10, 100, 1000, 10000].entries()) this.book.count('C0' + (77 + i), last.day, -1, n)
    const text = new Set<string>()
    for (const m of s) {
      if (dual && this.kinds.get(String(m.kind)) === 1) this.rare.set(String(m.kind), m.day)
      for (const v of m.words ?? []) if (!this.firstDual || this.candidates.has(v)) text.add(v)
    }
    if (!this.firstDual) {
      this.firstDual = f.day
      for (const w of text) this.candidates.set(w, 1)
    } else {
      const eligible: string[] = []
      for (const w of text) {
        const n = this.candidates.get(w)! + 1
        if (n > 5) this.candidates.delete(w)
        else {
          this.candidates.set(w, n)
          eligible.push(w)
        }
      }
      if (dual && f.day >= addMonths(this.firstDual, 12) && eligible.length >= 3)
        this.rareDates.push({ day: last.day, eligible })
    }
  }
  finish() {
    const last = this.prev,
      book = this.book
    if (!last || !this.first) return
    if (!book.evidence.gaps) for (const z of this.dark.values()) this.confirmSilence(z, last.day)
    if (this.totals.n('msg0') === this.totals.n('msg1') && this.totals.n('msg0') % 1000 === 0)
      book.win('M013', last.day, -1, this.totals.n('msg0'))
    if (!this.book.evidence.gaps && this.book.until > dateKey(calendar(last.day).getUTCFullYear(), 12, 31))
      for (const { day, eligible } of this.rareDates)
        if (eligible.filter((w) => this.candidates.has(w)).length >= 3) {
          book.win('C128', dateKey(calendar(last.day).getUTCFullYear(), 12, 31), -1, day, undefined, [day])
          break
        }
    if (
      last.day >= addMonths(this.first.day, 60) &&
      this.book.until > dateKey(calendar(last.day).getUTCFullYear(), 12, 31)
    )
      for (const k of this.rare.keys())
        if (this.kinds.get(k) === 1)
          book.win('H069', dateKey(calendar(last.day).getUTCFullYear(), 12, 31), -1, 1, undefined, [this.rare.n(k)])
  }
  private confirmSilence(z: { day: number; dual: number }, until: number) {
    const hundred = this.dualDates[z.dual + 99 + Number(this.dualDates[z.dual] === z.day)]
    if (hundred !== undefined && until >= Math.max(z.day + 365, hundred))
      this.book.win('M103', Math.max(z.day + 365, hundred))
  }
  add(m: Msg, segment: number) {
    const { day, p, hour: h, minute, text, clean: t, len, kind } = m,
      q = 1 - p,
      book = this.book,
      prev = this.prev,
      c = this.totals
    const date = calendar(day),
      y = date.getUTCFullYear(),
      month = date.getUTCMonth(),
      j = date.getUTCDate()
    if (prev && !this.years.has(y)) this.finish()
    if (!this.years.has(y)) this.years.set(y, new Year(y))
    const yr = this.years.get(y)!,
      u = yr.person[p],
      quarter = u.quarters[Math.floor(month / 3)]
    if (!this.days.has(day)) {
      const d = new Day(day)
      this.days.set(day, d)
      yr.days.push(d)
    }
    const d = this.days.get(day)!,
      flags = d.flags
    const own = (id: string, goal: number, stamp?: number) => book.count(id, day, p, goal, stamp, 1, undefined, m.id)
    const win = (id: string, value = 1, person = -1) => book.win(id, day, person, value, undefined, undefined, m.id)
    const mask = (key: string) => {
      const bits = flags.n(key) | (1 << p)
      flags.set(key, bits)
      return bits === 3
    }
    const both = (key: string, id: string, n: number, min: number) => {
      const a = c.add(key + p),
        b = c.n(key + q)
      if (a + b >= n && Math.min(a, b) >= min) win(id, a + b)
    }
    const add = (key: string, n = 1) => {
      u.add(key, n)
      quarter.add(key, n)
    }
    this.first ??= m
    this.prev = m
    if (prev && prev.t !== m.t && c.n('msg0') === c.n('msg1') && c.n('msg0') % 1000 === 0)
      book.win('M013', prev.day, -1, c.n('msg0'))
    if (!d.total) {
      d.earlyFirst = m.mixedSenders ? -2 : p
      if (!m.uncertain && h >= 5 && h < 8 && picture(m)) flags.add('firstPhoto')
    }
    if (prev?.day === day && !m.uncertain && !prev.uncertain && prev.p !== p) {
      d.turns++
      d.shortest = Math.min(d.shortest, m.t - prev.t)
    }
    if (!d.n[p] && d.n[q]) {
      this.dualDays++
      this.dualDates.push(day)
    }
    d.n[p]++
    d.last = m.mixedSenders ? -2 : p
    d.chars[p] += len
    d.hours[p] |= 1 << h
    if (h < 7) d.early[p]++
    if (h < 5) {
      flags.add('dawn' + p)
      own('P061', 1000)
      add('night')
    }
    if (h >= 5 && h < 8) {
      own('P062', 100)
      add('early')
    }
    if (h >= 7 && h < 12 && d.firstSeven === -1) d.firstSeven = m.mixedSenders ? -2 : p
    if (h >= 9 && h < 18 && weekday(day) <= 5) own('P060', 3000)
    if (minute < 10) d.start[p]++
    if (minute >= 1430) d.end[p]++
    if (!minute) {
      if (d.firstMinute === -1) d.firstMinute = m.mixedSenders ? -2 : p
      flags.add('zero' + p)
    }
    if (minute === 1439) {
      d.lastMinute = m.mixedSenders ? -2 : p
      flags.add('last' + p)
    }
    d.emojiOnly &&= !!len && m.emoji.length === len && !m.url && kind === MT.TEXT
    d.visualOnly &&= visual(m)
    d.voiceOnly &&= voice(m)
    d.noonOnly &&= h >= 12 && h < 14
    if (!this.minutes.has(minute)) {
      const size = this.minutes.add(minute).size
      if (size === 1439) {
        const slot = Array.from({ length: 1440 }, (_, i) => i).find((i) => !this.minutes.has(i))!
        book.missing(
          'C115',
          day,
          size,
          String(Math.floor(slot / 60)).padStart(2, '0') + ':' + String(slot % 60).padStart(2, '0')
        )
      } else if (size === 1000) win('C113', size)
      else if (size === 1400) win('C114', size)
      else if (size === 1440) win('C116', size)
    }
    if (d.dual && flags.add('dual') === 1) {
      this.dates.add(month + '/' + j)
      const ordinary = this.dates.size - Number(this.dates.has('1/29'))
      if (ordinary === 364) {
        for (let i = 0; i < 365; i++) {
          const date = calendar(dateKey(2001, 1, 1) + i)
          if (!this.dates.has(date.getUTCMonth() + '/' + date.getUTCDate())) {
            book.missing('C119', day, ordinary, date.toISOString().slice(5, 10))
            break
          }
        }
      }
      if (ordinary === 365) win('C143', this.dates.size)
      if (this.anniversaries.has(day)) win('M115')
    }
    if (book.evidence.seconds) {
      const moments = book.moments
      if (m.sec === 0 && month === 0 && j === 1 && mask('ny')) {
        const award = win('H032')
        if (moments?.startDay === day) moments.newYear = { kind: 'midnight', medal: award.day === day }
      }
      const id = seconds.get(m.sec)
      if (id) win(id, 1, p)
      if (prev?.t === m.t && prev.p !== p) {
        win('H060')
        if (moments && day >= moments.startDay && moments.sync?.kind !== 'close' && moments.sync?.time !== m.t) {
          // Both people sent in this second, so the January window already has both senders.
          const inNewYear =
            day === moments.startDay &&
            minute < 10 &&
            (moments.newYear ? m.sec === 0 : this.days.get(day - 1)?.end.every(Boolean))
          if (!inNewYear) moments.sync = { kind: 'same', time: m.t, count: (moments.sync?.count ?? 0) + 1 }
        }
        if (flags.add('syncHour' + h) === 1 && flags.add('syncHours') >= 3) win('H043', 3)
      }
    }
    if (minute === 671 && mask('1111')) win('H008')
    if (minute === 741) flags.add('1221' + p)
    if (minute === 1272 && flags.has('1221' + p)) win('H033', 1, p)
    if (h === month + 1 && minute % 60 === j && mask('mmdd')) win('H082')
    if (!simple(t)) {
      const [last, n] = this.dailyMinutes.get(p * 1440 + minute) ?? [-2, 0]
      if (last !== day) {
        const next = last === day - 1 ? n + 1 : 1
        this.dailyMinutes.set(p * 1440 + minute, [day, next])
        if (next >= 3) win('H036', next, p)
      }
    }
    add('messages')
    c.add('msg' + p)
    const total = c.add('messages')
    if (c.n('msg' + q))
      for (const [i, n] of [100, 1000, 5000, 10000, 50000, 100000, 500000, 1000000].entries())
        if (total >= n)
          book.win(
            'C0' + (17 + i),
            day,
            -1,
            total,
            undefined,
            i === 3 && total === 10000 && !m.uncertain ? [p, kind] : undefined,
            m.uncertain ? undefined : m.id
          )
    own('P019', 10000)
    if (kind !== MT.OTHER) {
      u.types.add(kind)
      quarter.types.add(kind)
      this.kinds.add(String(kind))
      book.collect('P053', day, p, 10, kind)
      const goal = kindGoals.get(kind)
      if (goal && (![MT.POKE, MT.RED_PACKET, MT.TRANSFER].includes(kind) || book.evidence.events)) own(...goal)
    }
    if (picture(m)) {
      d.images[p]++
      add('photo')
      both('photo', 'C108', 1000, 300)
    }
    if (sticker(m)) add('sticker')
    if (voice(m)) add('voice')
    if (visual(m) || voice(m) || kind === MT.VIDEO) add('media')
    if (
      m.links.some(({ url }) =>
        /^https?:\/\/(?:www\.)?(?:instagram\.com\/(?:p|reel)\/|threads\.(?:net|com)\/@[^/]+\/post\/|(?:x|twitter)\.com\/[^/]+\/status\/|tiktok\.com\/@[^/]+\/video\/|youtu\.be\/|youtube\.com\/(?:shorts\/|watch\?v=))[\w-]+/.test(
          url
        )
      )
    )
      d.links[p]++
    if (m.url || kind === MT.LINK) {
      add('links')
      own('P045', 500)
    }
    if (m.url || kind === MT.LINK || kind === MT.SHARE || kind === MT.FORWARD) {
      add('share')
      both('link', 'C109', 1000, 100)
    }
    const effective = simple(text) ? '' : text
    if (yr.days.length === 1 && d.total === 1) yr.first = m.uncertain ? '' : effective
    yr.last = m.uncertain ? '' : effective
    if (!len) return
    add('texts')
    add('chars', len)
    quarter.lengths.add(String(len))
    const chars = c.add('chars', len)
    c.add('chars' + p, len)
    if (c.n('chars' + q))
      for (const [i, n] of [800, 10000, 100000, 1000000, 10000000].entries())
        if (chars >= n) book.win('C0' + (25 + i), day, -1, chars, undefined, [c.n('chars0'), c.n('chars1')])
    book.count('P025', day, p, 1000000, undefined, len)
    if (len === 1) own('P030', 1000)
    if (len >= 2 && !m.url) {
      add('multi')
      if (text.endsWith('。')) add('dot')
    }
    if (len > 500) {
      win('P023', len, p)
      book.collect('P068', day, p, 12, y * 12 + month)
      add('long')
      add('longChars', len)
    }
    if (len > 1000) win('P114', len, p)
    if (len > 2000) win('P024', len, p)
    if (/[?？]/.test(text)) add('ask')
    if (/嘛$|啦$|嗚嗚$|呜呜$/.test(t)) own('P035', 300)
    if (/(?:呀{5}|啊{5}|喔{5}|okay{5})[呀啊喔y]*$/.test(t) && !m.laugh) own('P240', 30)
    if (!m.url && len >= 120 && !/[\p{P}\n\r]|```|~~~/u.test(text)) win('H077', len, p)
    if (text.split('\n').filter((v) => v.trim()).length >= 8) own('P075', 30)
    if (/^xd{10,}$/.test(t)) win('H091', t.length - 1, p)
    if (new Set((text.match(/(?:ha){2,}/gi) ?? []).map((x) => x.slice(0, 4))).size >= 3) win('H090', 3, p)
    if (text.length >= 21) {
      const punct = text.match(/\p{P}/gu)?.length ?? 0,
        letters = text.match(/[\p{L}\p{N}]/gu)?.length ?? 0
      if (punct >= 20 && letters && punct > letters) win('H067', punct, p)
    }
    if (
      effective &&
      len >= 4 &&
      kind === MT.TEXT &&
      !this.first.uncertain &&
      this.first.kind === MT.TEXT &&
      !m.reply &&
      day >= addMonths(this.first.day, 12) &&
      this.first.text === text
    )
      win('H078')
    for (const [id, n, re] of personal)
      if (re.test(text)) {
        own(id, n)
        if (id === 'P038' || id === 'P057' || id === 'P032') u.add(id)
      }
    if (t && !m.url && !m.reply) {
      if (t.length <= 12 || /^(好+|啊?对+|啊?對+)$/.test(t)) {
        for (const [id, n, re] of replyAwards) if (re.test(t)) own(id, n)
      }
      if (h >= 5 && h < 10 && /^(?:快|该|該)?起床(?:了|啦|啊|吧|咯|了吗|了嗎|了没|了沒)?$/.test(t)) own('P253', 30, day)
      if (/^我有(?:一)?[个個]朋友/.test(t)) own('P255', 20, segment)
    }
    if (m.emoji.length) add('emojis')
    for (const icon of m.emoji) {
      u.emoji.add(icon)
      quarter.emoji.add(icon)
      book.collect('P077', day, p, 100, icon)
      if (/[❤💖💕💞💝💗💓💙💚💛💜🧡🖤🤍🤎🩷🩵🩶]/u.test(icon)) own('P036', 1000)
    }
    const pureLaugh =
      m.laugh ||
      (/^lol+$/.test(t)
        ? 'lol'
        : /^w{3,}$/.test(t)
          ? 'www'
          : /^ㄏ{2,}$/.test(t)
            ? 'ㄏㄏ'
            : /^ㄎ{2,}$/.test(t)
              ? 'ㄎㄎ'
              : t === 'lmao'
                ? t
                : '')
    const laugh = pureLaugh || (/哈哈/.test(t) ? '哈' : /😂|🤣/u.test(t) ? '😂' : '')
    if (laugh) {
      add('laugh')
      if (pureLaugh) {
        u.laugh.add(laugh)
        quarter.laugh.add(laugh)
      }
      both('laugh', 'C110', 1000, 100)
      this.laughs.add(laugh)
      if (c.n('laugh' + q)) this.collectLaugh(day)
    }
    if (/^哈+$/.test(t)) {
      add('pure')
      add('pureLen', len)
    }
    const zh = text.match(/\p{Script=Han}/gu)?.length ?? 0,
      latin = text.match(/\b[a-z]+\b/gi) ?? []
    yr.flags.add('han', zh)
    add('ha', text.match(/哈/g)?.length ?? 0)
    const spaces = text.match(/\s/g)?.length ?? 0
    c.add('space' + p, spaces)
    c.add('zh' + p, zh)
    const visible = c.n('chars' + p)
    if (visible >= 100000 && c.n('zh' + p) >= visible * 0.8 && c.n('space' + p) * 9999 < visible)
      win('P131', visible, p)
    if (zh && latin.length) {
      add('mix')
      if (zh >= 10 && latin.length >= 5) own('P074', 30)
      const parts = text.match(/\p{Script=Han}+|\b[a-z]+\b/giu) ?? []
      if (parts.filter((v, i) => i && /[a-z]/i.test(v) !== /[a-z]/i.test(parts[i - 1])).length >= 5) own('P182', 30)
    }
    if (pureLaugh && latin.length) {
      add('latin')
      if (text === text.toUpperCase()) add('caps')
      if (text === text.toLowerCase()) add('lower')
    }
    add('we', t.match(/我們|我们|\bwe\b/g)?.length ?? 0)
    add('pronouns', t.match(/[我你他她]們?|[我你他她]们?|\b(?:we|you|they|i|he|she)\b/g)?.length ?? 0)
    if (morning(t)) {
      mask('morning')
      if (m.mixedSenders && d.greeting === -1) d.greeting = -2
      if (d.greeting === -1) {
        d.greeting = p
        own('P054', 100)
        add('gm')
      }
    }
    if (goodnight.has(t)) {
      if (night(t)) {
        mask('night')
        if (m.mixedSenders && d.night === -1) d.night = -2
        if (d.night === -1) {
          d.night = p
          own('P055', 100)
        }
      }
      {
        const evening = day - Number(h < 12)
        for (const key of t === '早唞' ? ['gn', 'canton'] : ['gn']) {
          c.set(key + p, evening)
          if (c.get(key + q) === evening) {
            if (key === 'gn') {
              this.firstNight ??= day
              book.count('M021', day, -1, 30, evening, 1, [this.firstNight], m.id)
              book.count('M102', day, -1, 100, evening, 1, [this.firstNight], m.id)
            } else book.count('M133', day, -1, 100, evening, 1, undefined, m.id)
          }
        }
      }
    }
    if (
      ((h >= 11 && h < 14) || (h >= 17 && h < 20)) &&
      /吃飽沒|吃飯了嗎|吃饭了吗|吃了沒|吃了没|食咗未|呷飽未|makan already/.test(t)
    )
      own('P056', 50, day)
    if (/到家了|到家啦|返到屋企|到咗屋企/.test(t)) {
      own('P058', 50)
      if (flags.add('safe' + p) === 1) add('safe')
    }
    if (/從明天開始|从明天开始/.test(t)) own('P137', 10, day)
    if (/下次一定/.test(t)) own('P138', 30, segment)
    if (/多喝水|飲多啲水/.test(t)) own('P139', 10, day)
    if (minute >= 1050 && minute < 1260 && /^(收工喇|放工啦|我收工了)$/.test(t) && !/[?？]/.test(text))
      own('P237', 50, day)
    holidays.forEach((re, i) => {
      if (re.test(t)) {
        book.collect('P082', day, p, 5, i)
        const dates = [dateKey(y, 1, 1), dateKey(y, 12, 25), 0, 0, 0, dateKey(y, 2, 14), 0, 0, 0, dateKey(y, 10, 31)]
        if (dates[i] && day > dates[i] && day <= dates[i] + 7 && /補祝|补祝|遲來的|迟来的/.test(t)) win('P133', 1, p)
      }
    })
    if (h >= 18 && /颱風假|停班停課/.test(t)) {
      flags.add('stormN')
      if (mask('storm') && flags.n('stormN') > 20) win('C151', flags.n('stormN'))
    }
    if (h >= 21 && /yum cha|飲茶/.test(t) && mask('tea')) book.count('C160', day, -1, 30, day)
    if (/烤肉/.test(t)) flags.add('grill' + p)
    if (/撈魚生|撈生|\blo hei\b/.test(t)) flags.add('fish' + p)
    if (meal(t) || /食乜|食咩好/.test(t)) both('eat', 'M111', 200, 20)
    if (/食乜|食咩/.test(t)) {
      flags.add('eatN')
      if (mask('eat') && flags.n('eatN') >= 5) win('M132', flags.n('eatN'))
    }
    if (/明年今天|下年今日|明年今日/.test(t) && calendar(dateKey(y + 1, month + 1, j)).getUTCDate() === j)
      for (let i = -3; i <= 3; i++) this.anniversaries.add(dateKey(y + 1, month + 1, j) + i)
    for (const match of t.matchAll(/(?:^|[^\d])(20\d\d)\s*年/g)) {
      const target = Number(match[1])
      if (target > y && !this.future.has(target * 2 + p)) this.future.set(target * 2 + p, day)
      if (target === y && day >= addMonths(this.future.get(target * 2 + q) ?? day, 12)) win('H070')
    }
    this.regional.process(book, m, yr, flags)
    if (d.dual && Array.from(flags.keys()).filter((k) => k.startsWith('script')).length >= 5) win('C159', 5)
    if (effective && m.repeated !== false) {
      const n = this.repeated.add(p + text)
      if (n === 300) win('P113', 300, p)
      const other = this.repeated.n(q + text)
      if (other && n + other >= 100 && !book.evidence.gaps) {
        const z = this.dark.get(text)
        if (z) this.confirmSilence(z, day - 1)
        this.dark.set(text, { day, dual: this.dualDays })
      }
    }
    m.words = words(t)
    for (const w of m.words) {
      quarter.words.add(w)
      const a = this.vocabulary.get(w) ?? [0, 0]
      this.vocabulary.set(w, a)
      if (++a[p] === 20 && a[q] >= 20) book.collect('M033', day, -1, 10, w)
      const dates = this.wordDates.get(w) ?? []
      if (a[p] === 1) dates[p] = day
      if (a[p] + a[q] === 100) dates[2] = day
      this.wordDates.set(w, dates)
      if (a[p] === 50 && a[q] >= 50) book.win('M086', day, -1, a[p] + a[q], undefined, [...dates])
    }
  }
}
