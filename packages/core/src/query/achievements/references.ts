import { type Ledger, type Msg, type Year, Counts, calendar, addMonths, week, picture } from './model'
type Edge = {
  m: Msg
  seg: number
  root: string
  depth: number
  parent?: Edge
  firstReply?: number
  children: Set<string>
  counts: Counts
  days: Set<number>[]
}
function forum(u: URL) {
  const host = u.hostname.replace(/^www\./, '')
  if (host === 'ptt.cc')
    return (
      u.pathname
        .match(/^\/bbs\/([\w-]+)\/(M\.[\w.]+)\.html$/)
        ?.slice(1)
        .join('/') || ''
    )
  if (host === 'dcard.tw') return u.pathname.match(/\/p\/(\d+)/)?.[1] || ''
  return ''
}
export class References {
  private edges = new Map<string, Edge>()
  private links = new Map<string, number[]>()
  private shares = [
    new Map<string, { segment: number; ts: number }>(),
    new Map<string, { segment: number; ts: number }>(),
  ]
  private channels = new Map<string, { week: number; n: number; urls: Set<string> }>()
  private counts = new Counts()
  private ptt = [new Set<string>(), new Set<string>()]
  private albums = [new Set<string>(), new Set<string>()]
  private evening = 0
  private recent: Edge[] = []
  private previous?: Edge
  private pending = [-1, -1]
  private last = [-1, -1]
  private fileNames = new Map<string, Set<string>>()
  private chains: { root: string; first: number; last: number }[] = []
  private crossed = false

  private linkRuns: Edge[][] = []
  private cited = new Map<number, number>()
  constructor(private book: Ledger) {}
  process(s: Msg[], years: Map<number, Year>) {
    const book = this.book,
      f = s[0]
    const moments = book.moments
    const batch = [new Map<string, [number, number]>(), new Map<string, [number, number]>()]
    const last: Array<Msg | undefined> = []
    for (const x of s) last[x.p] = x
    const ids = [new Set<string>(), new Set<string>()],
      old = [new Set<number>(), new Set<number>()],
      urls = [new Set<string>(), new Set<string>()],
      used = [false, false]
    let sky = new Set<string>(),
      photo = false,
      prev: Msg | undefined
    for (const m of s) {
      const { day, p, minute, hour, url, clean: t, reply } = m,
        q = 1 - p,
        date = calendar(day),
        year = date.getUTCFullYear(),
        month = date.getUTCMonth(),
        yr = years.get(year)!
      const u = yr.person[p],
        when = day * 1440 + minute
      const win = (id: string, value = 1, who = -1) => book.win(id, day, who, value)
      if (prev?.p !== p || prev.day !== day) {
        sky = new Set()
        photo = false
      }
      prev = m
      if (picture(m)) photo = true
      for (const a of ['月亮', '晚霞', '彩虹', '流星', '日落', '夕陽']) if (t.includes(a)) sky.add(a)
      if (photo)
        for (const k of sky) {
          this.counts.set(k + p, day)
          if (this.counts.get(k + q) === day) win('M054')
        }
      if (url || m.len) {
        if (this.pending[p] >= 0 && when > this.pending[p] + 1)
          book.count('P238', Math.floor(this.pending[p] / 1440), p, 50)
        this.pending[p] = url && m.singleUrl && when > this.last[p] + 1 && this.last[p] !== -1 ? when : -1
        this.last[p] = when
      }
      if (m.file) {
        const a = m.file.match(/^(.+?)[ _-]*(final\d*|最終版\d*|最终版\d*|v\d+(?:\.\d+)*)(\.[a-z0-9]+)$/i)
        if (a) {
          const key = p + a[1] + a[3],
            set = this.fileNames.get(key) ?? new Set<string>()
          set.add(a[2].toLowerCase())
          this.fileNames.set(key, set)
          if (set.size >= 3 && [...set].some((x) => /^final|^最/.test(x))) win('P127', set.size, p)
        }
      }
      for (const { url, track } of m.links) {
        const a = new URL(url),
          host = a.hostname.replace(/^www\./, ''),
          post = forum(a)
        urls[p].add(url)
        const domain = host.match(
          /(?:^|\.)([a-z\d-]+\.(?:com\.tw|com\.hk|com\.my|com\.sg|co\.uk|co\.jp|org\.tw|edu\.tw|gov\.tw|org\.hk|edu\.hk|gov\.hk|co\.th|co\.id|com\.ph|com\.vn|tw|hk|sg|my|vn|ph|com|org|net|cc|edu|dev|app|io|me|tv))$/
        )?.[1]
        if (
          domain &&
          !/^(?:(?:com|net|edu|org|gov)\.(?:hk|tw|sg|my|ph|vn)|github\.io|blogspot\.com|vercel\.app|pages\.dev|web\.app)$/.test(
            domain
          )
        )
          book.collect('P079', day, p, 50, domain)
        const channel =
          host === 't.me'
            ? a.pathname.match(/^\/(?:s\/)?([a-z0-9_]+)\/\d+\/?$/i)?.[1]
            : host === 'instagram.com'
              ? a.pathname.match(/^\/([\w.]+)\/(?:p|reel)\/[\w-]+\/?$/)?.[1]
              : /^(x\.com|twitter\.com)$/.test(host)
                ? a.pathname.match(/^\/(\w+)\/status\/\d+\/?$/)?.[1]
                : undefined
        if (channel && !/^(p|reel|s)$/.test(channel)) {
          const k = p + '/' + host + '/' + channel,
            w = week(day)
          let run = this.channels.get(k)
          if (!run || run.week < w - 7) this.channels.set(k, (run = { week: w - 7, n: 0, urls: new Set() }))
          if (run.week < w && !run.urls.has(url)) {
            run.urls.add(url)
            run.week = w
            if (++run.n === 12) win('P080', 12, p)
          }
        }
        if (post && host === 'ptt.cc') {
          this.ptt[p].add(post)
          if (this.ptt.every((set) => set.size >= 50)) win('C148', 100)
          if (post.startsWith('Gossiping/')) book.count('P167', day, p, 30)
          this.counts.set('board' + post.split('/')[0], 1)
          if (this.ptt[q].size && [...this.counts.keys()].filter((k) => k.startsWith('board')).length >= 20)
            win('C149', 20)
        }
        if (post && host === 'dcard.tw') book.count('P168', day, p, 100)
        if (post) {
          const k = host + post
          if (!this.counts.has(k + p)) this.counts.set(k + p, day)
          if (day - (this.counts.get(k + q) ?? day) >= 30) win('M126')
        }
        if (host === 'hko.gov.hk' || host.endsWith('.hko.gov.hk')) {
          this.counts.add('hko' + p)
          if (this.counts.add('hko') >= 20 && this.counts.get('hko' + q)) win('C156', 20)
        }
        if (
          ((month === 10 && date.getUTCDate() === 11) || (month === 11 && date.getUTCDate() === 12)) &&
          ((/^(?:shopee\.(?:tw|sg|com\.my|co\.th|vn|ph|co\.id))$/.test(host) &&
            /\/product\/\d+\/\d+|-i\.\d+\.\d+/.test(a.pathname)) ||
            (/^lazada\.(?:sg|com\.my|co\.th|vn|com\.ph|co\.id)$/.test(host) && /-i\d+/.test(a.pathname)))
        ) {
          this.counts.set('sale' + p, day)
          if (this.counts.get('sale' + q) === day) win('C168')
        }
        // Compare the normalized URL locally. Track IDs and host names are not article identities.
        if (moments && !moments.link && day >= moments.startDay) {
          const earlier = this.shares[q].get(url)
          if (earlier && earlier.segment !== f.id) {
            moments.link = { first: q, sent: earlier.ts, returned: m.t }
            for (const entries of this.shares) entries.clear()
          } else if (!this.shares[p].has(url)) this.shares[p].set(url, { segment: f.id, ts: m.t })
        }
        for (const key of [url, track].filter(Boolean)) {
          const old = this.links.get(key) ?? [0, 0, 0, 0]
          if (old[q] && old[q] !== f.id) win(key === url ? 'M006' : 'M007')
          old[p] ||= f.id
          old[p + 2] ||= day
          if (key === url && day - old[p + 2] >= 30) book.collect('P128', day, p, 10, key)
          this.links.set(key, old)
        }
        if (track) {
          u.songs.add(track)
          book.collect('P049', day, p, 100, track)
          if (hour >= 18 || hour < 6) {
            const e = day - Number(hour < 6)
            if (this.evening !== e) {
              this.albums = [new Set(), new Set()]
              this.evening = e
            }
            this.albums[p].add(track)
            if (this.albums.every((x) => x.size >= 3)) win('M045', 6)
          }
        }
      }
      const parent = reply ? this.edges.get(reply) : undefined
      if (!m.key && !parent) {
        this.previous = undefined
        this.recent = []
        continue
      }
      const edge: Edge = {
        m,
        seg: f.id,
        depth: 0,
        root: m.key || '',
        children: new Set(),
        counts: new Counts(),
        days: [new Set(), new Set()],
      }
      if (m.key) {
        m.words = undefined
        this.edges.set(m.key, edge)
      }
      if (!m.uncertain && m.links.length === 1 && m.key) {
        if (this.recent.at(-1)?.m.p !== p) this.recent = []
        this.recent.push(edge)
        this.recent = this.recent.slice(-3)
        if (this.recent.length === 3 && new Set(this.recent.map((x) => x.m.url)).size === 3)
          this.linkRuns.push(this.recent)
      } else this.recent = []
      if (parent) {
        const a = parent.m,
          delta = day - a.day,
          c = parent.counts
        const y0 = calendar(a.day),
          age = year - y0.getUTCFullYear()
        if (day > addMonths(a.day, 12)) win('H018', delta, p)
        if (day > addMonths(a.day, 36)) win('H019', delta, p)
        if (age === 1 && month === y0.getUTCMonth() && date.getUTCDate() === y0.getUTCDate()) {
          this.counts.set('year' + p, day)
          if (this.counts.get('year' + q) === day && this.counts.get('old' + q) !== a.id) win('H039')
          this.counts.set('old' + p, a.id)
        }
        parent.days[p].add(day)
        if (parent.days[q].size > 1 || (parent.days[q].size === 1 && !parent.days[q].has(day))) win('M048')
        const quarter = age * 4 + Math.floor(month / 3) - Math.floor(y0.getUTCMonth() / 3)
        if (quarter >= 1 && quarter <= 4) {
          c.set('quarter', c.n('quarter') | (1 << quarter))
          c.add('by' + p)
          if (c.n('quarter') === 30 && c.has('by' + q)) win('C093', 4)
        }
        const months = c.n('m' + year) | (1 << month)
        c.set('m' + year, months)
        c.add(year + '/' + p)
        if (c.has(year + '/' + q) && months.toString(2).replaceAll('0', '').length >= 6) yr.flags.add('evergreen')
        if (age > 0) {
          yr.flags.set('old' + p + a.id, 1)
          if (last[q] && (last[q]!.t > m.t || (last[q]!.t === m.t && last[q]!.id > m.id))) yr.flags.add('responded' + p)
        }
        if (a.reply) {
          const root = this.edges.get(a.reply)
          if (root) {
            root.children.add(reply)
            root.counts.add('branch' + p)
            if (root.children.size >= 3 && root.counts.has('branch' + q)) win('C094', root.children.size)
          }
        }
        if (this.previous?.depth && this.previous.depth >= 5 && this.previous.root === reply) win('H053')
        if (a.p === p) {
          if (delta >= 7 && m.len) book.count('P066', day, p, 10)
          if (a.singleUrl || /^\d+(?:[./-]\d+){0,2}$/.test(a.clean)) book.collect('P130', day, p, 10, a.id)
        } else {
          if (!this.cited.has(a.id)) this.cited.set(a.id, day)
          u.referenced.add(reply)
          book.count('P116', day, p, 1000)
          if (delta > 7) win('P016', delta, p)
          if (delta > 30) win('P017', delta, p)
          if (delta === 1000) win('H037', 1000)
          if (delta === 1) {
            if (m.first) book.count('P064', day, p, 30, day)
            this.counts.set('minute' + p, when)
            if (this.counts.get('minute' + q) === when) win('H054')
          }
          ids[p].add(reply)
          const citedFive = ids[p].size === 5 ? win('P065', 5, p) : undefined
          if (moments && moments.replies?.kind !== 'batch' && a.day >= moments.startDay && a.t < m.t) {
            if (!batch[p].has(reply)) batch[p].set(reply, [a.t, m.t])
            if (batch[p].size === 5) {
              moments.replies = {
                kind: 'batch',
                person: p,
                edges: Array.from(batch[p].values()),
                medal: citedFive?.day === day,
              }
            }
          }
          if (parent.seg !== f.id) {
            old[p].add(parent.seg)
            if (old[p].size === 3) win('P099', 3, p)
          }
          if (a.url) {
            if (parent.seg === f.id) used[p] = true
            if (a.links.some((link) => forum(new URL(link.url))) && /[?？]$/.test(m.text))
              book.count('M125', day, -1, 30)
          }
          if (a.links.some((link) => link.track && m.links.some((x) => x.track === link.track))) win('M046')
          edge.depth = parent.depth + 1
          edge.root = parent.root
          if (edge.depth >= 8) {
            win('M072', edge.depth)
            if (moments && !moments.replies && day >= moments.startDay) {
              // Trace direct parents, not the most recent eight replies in the chat.
              const path: [number, number][] = []
              let child = m
              while (path.length < 8) {
                const previous = this.edges.get(child.reply)?.m
                if (!previous || previous.day < moments.startDay || previous.t >= child.t || previous.p === child.p)
                  break
                path.push([previous.t, child.t])
                child = previous
              }
              if (path.length === 8)
                moments.replies = { kind: 'chain', person: 1 - p, edges: path.reverse(), medal: false }
            }
          }
          if (!this.crossed) {
            edge.parent = parent
            edge.firstReply = parent.firstReply ?? m.t
            if (edge.depth >= 3) {
              // A prior completed path A must bracket a reply on this path B (A B A B).
              for (let i = this.chains.length - 1; i >= 0; i--) {
                const a = this.chains[i]
                if (a.last <= edge.firstReply) break
                if (a.root === edge.root || a.last >= m.t) continue
                let earlier: Edge | undefined = parent
                while (earlier?.depth && earlier.m.t >= a.last) earlier = earlier.parent
                if (earlier?.depth && earlier.m.t > a.first) {
                  win('M071')
                  this.crossed = true
                  break
                }
              }
              this.chains.push({ root: edge.root, first: edge.firstReply, last: m.t })
            }
          }
        }
        if (
          a.p === p &&
          delta >= 90 &&
          a.len >= 12 &&
          s.some((x) => x.t < m.t && x.p !== p && !x.reply && x.text.includes(a.text))
        )
          win('H056')
      }
      this.previous = edge
    }
    if (used.every(Boolean) && urls.every((z) => z.size >= 3)) book.win('M047', s.at(-1)!.day)
  }
  finish() {
    for (const run of this.linkRuns)
      if (run.every((z) => this.cited.has(z.m.id)))
        this.book.win('P067', Math.max(...run.map((z) => this.cited.get(z.m.id)!)), 1 - run[0].m.p, 3)
  }
}
