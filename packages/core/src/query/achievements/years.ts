import { goodnight } from './regional'
import { Counts, type Ledger, type Year, type Period, people, dateKey, calendar, weekday, week } from './model'

function wordSet(periods: Period[]) {
  const c = new Counts()
  for (const q of periods) for (const [w, n] of q.words) c.add(w, n)
  return c
}
function tops(c: Counts, k: number) {
  const a = c.top(k)
  return a.length === k ? a.sort().join('/') : null
}
function share(c: Counts) {
  return c.n(c.winner()) / c.total()
}

export function annualRules(book: Ledger, years: Year[], first: number) {
  const full = (yr: Year) => first <= dateKey(yr.y, 1, 1) && book.until > yr.end
  const quarters = years.flatMap((y) =>
    y.person[0].quarters.map((q, i) => ({
      period: [q, y.person[1].quarters[i]],
      end: dateKey(y.y, i * 3 + 4, 0),
      start: dateKey(y.y, i * 3 + 1, 1),
    }))
  )
  for (let i = 1; i < quarters.length; i++) {
    const a = quarters[i - 1],
      z = quarters[i]
    if (first > a.start || z.end >= book.until || a.end + 1 !== z.start) continue
    const [x, y] = a.period,
      [v, w] = z.period
    if (
      [x, y, v, w].every((t) => t.n('messages') >= 100) &&
      [x, y].every((t) => t.n('voice') < 0.05 * t.n('messages')) &&
      [v, w].every((t) => t.n('voice') >= 0.3 * t.n('messages'))
    )
      book.win('C095', z.end)
    if (
      [x, y, v, w].every((t) => t.laugh.total() >= 20 && t.laugh.winner()) &&
      x.laugh.winner() !== y.laugh.winner() &&
      v.laugh.winner() === w.laugh.winner()
    )
      book.win('M034', z.end)
    for (const p of people) {
      const u = a.period[p],
        o = a.period[1 - p],
        b = z.period[p],
        c = z.period[1 - p]
      if (
        u.n('start') + o.n('start') >= 50 &&
        b.n('start') + c.n('start') >= 50 &&
        3 * u.n('start') >= 7 * o.n('start') &&
        3 * c.n('start') >= 7 * b.n('start')
      )
        book.win('M073', z.end)
      if (
        [u, o, b, c].every((t) => t.n('texts') >= 100) &&
        u.lengths.median() >= 2 * o.lengths.median() &&
        c.lengths.median() >= 2 * b.lengths.median()
      )
        book.win('M074', z.end)
      if (
        [u, o, b, c].every((t) => t.n('texts') >= 100) &&
        Array.from(o.words).some(([k, n]) => n >= 20 && u.words.n(k) <= 1 && b.words.n(k) >= 20 && c.words.n(k) >= 20)
      )
        book.win('M030', z.end)
    }
  }
  const complete = quarters.filter((q) => first <= q.start && q.end < book.until)
  const adopted = [new Counts(), new Counts()]
  for (const quarter of complete.slice(1)) {
    for (const p of people)
      for (const [word, n] of quarter.period[1 - p].words)
        if (complete[0].period[p].words.n(word) >= 20 && !complete[0].period[1 - p].words.has(word))
          adopted[p].add(word, n)
    if (adopted.every((c) => Array.from(c.values()).some((n) => n >= 20))) {
      book.win('M053', quarter.end)
      break
    }
  }
  for (const [index, yr] of years.entries()) {
    if (!full(yr)) continue
    const {
      y,
      end,
      days,
      person: [a, b],
      flags,
    } = yr
    const prev = years[index - 1]?.y === y - 1 && full(years[index - 1]) ? years[index - 1] : null
    const ds = days.filter((d) => d.dual)
    const n = a.n('messages') + b.n('messages'),
      total = a.n('texts') + b.n('texts')
    const bothActive = a.n('messages') > 0 && b.n('messages') > 0
    const chats = a.n('start') + b.n('start') + flags.n('ambiguousStart')
    const win = (id: string, v = 1, p = -1) => book.win(id, end, p, v, y)
    const weekend = days.filter((d) => weekday(d.day) > 5).reduce((s, d) => s + d.total, 0)
    const months = Array.from({ length: 12 }, (_, i) => ds.filter((d) => calendar(d.day).getUTCMonth() === i))
    const sizes = months.map((m) => m.length)
    const q = Array.from({ length: 4 }, (_, i) => sizes.slice(3 * i, 3 * i + 3).reduce((x, y) => x + y))
    const slots = new Counts()
    for (const d of ds)
      for (let h = 0; h < 24; h++) if (d.hours.every((x) => x & (1 << h))) slots.add(weekday(d.day) + '/' + h)
    if (Math.max(...slots.values()) >= 30) win('Y014', Math.max(...slots.values()))
    if (ds.length === end - dateKey(y, 1, 1) + 1) win('Y001', ds.length)
    if (flags.n('sync') >= 30 && flags.n('syncDays') >= 10) win('Y002', flags.n('sync'))
    const late = ds.filter((d) => d.hours.every((x) => x & 31)).length
    if (late >= 60) win('Y003', late)
    if (flags.n('fight') >= 100) win('Y004', flags.n('fight'))
    if (Math.min(a.n('messages'), b.n('messages')) >= 10000)
      book.win('Y005', end, -1, n, y, [a.n('messages'), b.n('messages')])
    if (Math.min(...sizes) >= 4 && Math.max(...sizes) <= 2 * Math.min(...sizes)) win('Y006', ds.length)
    if (flags.has('reunion') && ds.filter((d) => d.day >= flags.n('reunion')).length >= 30)
      win('Y007', ds.filter((d) => d.day >= flags.n('reunion')).length)
    if (q[0] && q[0] < q[1] && q[1] < q[2] && q[2] < q[3] && q[3] - q[0] >= 20) win('Y008', q[3] - q[0])
    if (
      calendar(first).getUTCFullYear() <= y - 5 &&
      sizes.filter(Boolean).length >= 6 &&
      ds.at(-1)!.day >=
        dateKey(calendar(first).getUTCFullYear() + 5, calendar(first).getUTCMonth() + 1, calendar(first).getUTCDate())
    )
      win('Y009')
    const weekends = ds.filter((d) => weekday(d.day) > 5)
    if (new Set(weekends.map((d) => week(d.day))).size >= 30 && weekends.length >= 0.8 * ds.length)
      win('Y010', weekends.length)
    if (flags.n('letters') >= 12 && flags.n('letterMonths') >= 6) win('Y011', flags.n('letters'))
    if (months.every((m) => m.some((d) => d.images.every(Boolean)))) win('Y012', 12)
    if (ds.length >= 100 && ds.filter((d) => d.total <= 10).length >= 0.8 * ds.length) win('Y013', ds.length)
    if (Math.min(a.songs.size, b.songs.size) >= 20 && Array.from(a.songs).filter((s) => b.songs.has(s)).length >= 5)
      win('Y015')
    if (
      people.every(
        (p) =>
          yr.person[p].months.filter((v, i) => v > yr.person[1 - p].months[i] && v + yr.person[1 - p].months[i] >= 10)
            .length >= 5
      )
    )
      win('Y017')
    const halves = [
      ds.filter((d) => calendar(d.day).getUTCMonth() < 6),
      ds.filter((d) => calendar(d.day).getUTCMonth() >= 6),
    ]
    if (halves.every((s, i) => s.length >= 20 && s.filter((d) => weekday(d.day) > 5 === !i).length >= 0.8 * s.length))
      win('Y023')
    if (n >= 1000 && ds.some((d) => d.total > 0.8 * n && Math.min(...d.n) >= 100))
      win('Y025', Math.max(...ds.map((d) => d.total)))
    if (ds[0]?.day === dateKey(y, 1, 1) && ds.at(-1)!.day === end) win('Y039')
    if (bothActive && n >= 100 && yr.first && yr.first === yr.last) win('Y040')
    const high = Math.max(a.n('messages'), b.n('messages'))
    if (n >= 1000 && 617 * n <= 1000 * high && 1000 * high <= 619 * n) win('Y041', Math.round((high / n) * 1000) / 10)
    if (n >= 1000 && Math.min(a.n('messages'), b.n('messages')) >= 100) {
      if (weekend < 0.2 * n) win('C111', n - weekend)
      if (weekend > 0.55 * n) win('C112', weekend)
    }
    if (flags.n('han') >= 10000 && a.n('ha') && b.n('ha') && 20 * (a.n('ha') + b.n('ha')) >= flags.n('han'))
      win('C117', a.n('ha') + b.n('ha'))
    if (q.every((x) => x === 1) && ds.every((d) => d.chars.every((x) => x >= 100))) win('C069', 4)
    if (days.length <= 5 && n >= 1000 && Math.min(a.n('messages'), b.n('messages')) >= 300) win('H020', n)
    if (n > 10000 && high <= 0.52 * n) book.win('M012', end, -1, n, y, [a.n('messages'), b.n('messages')])
    if (chats > 100 && !flags.has('ambiguousStart') && Math.max(a.n('start'), b.n('start')) <= 0.55 * chats)
      book.win('M014', end, -1, chats, y, [a.n('start'), b.n('start')])
    const chars = [a.n('chars'), b.n('chars')],
      texts = [a.n('texts'), b.n('texts')]
    if (
      Math.min(...texts) >= 100 &&
      Math.max(...texts) >= 3 * Math.min(...texts) &&
      Math.min(...chars) >= 0.95 * Math.max(...chars)
    )
      win('M096', Math.abs(chars[0] - chars[1]))
    const media = a.n('media') + b.n('media')
    if (
      total >= 500 &&
      media >= 100 &&
      people.some((p) => chars[p] >= 0.75 * (chars[0] + chars[1]) && yr.person[1 - p].n('media') >= 0.75 * media)
    )
      win('M097', media)
    if (ds.length >= 100) {
      const v = new Counts()
      for (const d of ds) v.add(String(d.total))
      const mean = ds.reduce((sum, d) => sum + d.total, 0) / ds.length
      if (mean >= 5 * v.median()) book.win('X099', end, -1, mean, y, [mean, v.median()])
    }
    const cmp = (id: string, x: number, z: number, goal: number) => {
      if (bothActive && Math.max(x, z) >= goal && Math.max(x, z) >= 1.2 * Math.min(x, z) && x !== z)
        book.win(id, end, x > z ? 0 : 1, Math.max(x, z), y, [x, z])
    }
    const ranks: [string, string, number][] = [
      ['I001', 'messages', 1000],
      ['I002', 'ice', 10],
      ['I003', 'start', 50],
      ['I005', 'night', 100],
      ['I006', 'early', 100],
      ['I007', 'sticker', 100],
      ['I008', 'photo', 100],
      ['I009', 'share', 50],
      ['I010', 'chars', 10000],
      ['I011', 'long', 5],
      ['I012', 'laugh', 100],
      ['I013', 'ask', 100],
      ['I014', 'close', 50],
      ['I015', 'voice', 50],
      ['I021', 'safe', 30],
      ['I022', 'gm', 30],
      ['I028', 'jio', 30],
      ['I029', 'echo', 30],
      ['I030', 'P038', 30],
      ['I031', 'P057', 30],
      ['I032', 'P032', 100],
    ]
    for (const [id, k, goal] of ranks) cmp(id, a.n(k), b.n(k), goal)
    for (const p of people) {
      const u = yr.person[p]
      if (bothActive && u.n('long') >= 5 && u.n('long') >= 1.2 * yr.person[1 - p].n('long') && u.n('longChars') >= 5000)
        book.win('I017', end, p, u.n('longChars'), y, [a.n('long'), b.n('long')])
    }
    if (flags.has('evergreen')) win('Y022')
    if (
      people.every(
        (p) => flags.has('responded' + p) && [...flags.keys()].filter((k) => k.startsWith('old' + p)).length >= 3
      )
    )
      win('Y018')
    const nights = yr.person.map((u) =>
      [0, 2].map((i) => {
        const v = new Counts()
        for (const q of u.quarters.slice(i, i + 2)) for (const [k, n] of q.goodnight) v.add(k, n)
        return v
      })
    )
    if (
      nights.flat().every((x) => x.total() >= 20) &&
      people.every((p) => {
        const t = nights[1 - p][0].winner()
        return (
          t &&
          goodnight.get(t) !== goodnight.get(nights[p][0].winner()) &&
          nights[p][0].n(t) <= 1 &&
          nights[p][1].n(t) >= 10
        )
      })
    )
      win('M148')
    cmp('I018', a.emoji.size, b.emoji.size, 50)
    cmp('I019', a.songs.size, b.songs.size, 30)
    cmp('I020', a.referenced.size, b.referenced.size, 100)
    for (const p of people) {
      const u = yr.person[p],
        v = yr.person[1 - p],
        t = u.n('texts'),
        count = u.n('messages')
      const hit = (id: string, x: number) => win(id, x, p)
      if (
        book.evidence.seconds &&
        u.latency.total() >= 100 &&
        v.latency.total() >= 100 &&
        u.latency.median() > 0 &&
        u.latency.median() <= 30 &&
        v.latency.median() >= u.latency.median() * 1.2
      )
        book.win('I004', end, p, u.latency.median(), y, [a.latency.median(), b.latency.median()])
      if (chats >= 100 && u.n('start') > 0.7 * chats) hit('P010', u.n('start'))
      if (book.evidence.seconds && u.latency.total() >= 500 && u.latency.median() < 10) hit('P013', u.latency.median())
      if (!flags.has('ambiguousStart') && v.n('start') >= 100) {
        if (u.firstReply.total() >= 0.95 * v.n('start')) hit('P014', u.firstReply.total())
        if (u.firstReply.total() >= 0.9 * v.n('start') && u.firstReply.median() > 300)
          hit('P015', u.firstReply.median())
      }
      if (u.words.winner() === 'can lah' && u.words.n('can lah') >= 20) hit('P198', u.words.n('can lah'))
      if (t >= 1000 && u.n('chars') < 5 * t) hit('P026', u.n('chars') / t)
      if (u.n('photo') >= 1000 && u.n('links') >= 300) hit('P063', u.n('photo'))
      if (u.n('runs') >= 100 && u.n('dualCount') > 4 * u.n('runs')) hit('P109', u.n('dualCount') / u.n('runs'))
      if (u.n('multi') >= 500 && u.n('dot') >= 0.6 * u.n('multi')) hit('P141', u.n('dot'))
      if (
        u.daytime.total() >= 30 &&
        u.nighttime.total() >= 30 &&
        u.daytime.median() >= Math.max(300, 5 * u.nighttime.median()) &&
        u.nighttime.median() <= 60
      )
        hit('P147', u.nighttime.median())
      if (u.sweets.total() >= 20 && u.sweets.n('全糖') > 0.8 * u.sweets.total()) hit('P153', u.sweets.n('全糖'))
      if (t >= 500 && u.n('mix') > 0.4 * t) hit('P181', u.n('mix'))
      if (u.asian.total() >= 100 && u.asian.winner() === 'lor') hit('P202', u.asian.n('lor'))
      if (u.n('english') >= 300 && u.n('local') > 0.3 * u.n('english')) hit('P204', u.n('local'))
      if (u.n('kopiDays') >= 100) hit('P221', u.n('kopiDays'))
      if (u.n('latin') >= 100 && u.n('caps') >= 0.8 * u.n('latin')) hit('P228', u.n('caps'))
      if (count >= 300 && u.n('voice') >= 0.3 * count) hit('P242', u.n('voice'))
      const old = prev?.person[p]
      if (
        old &&
        old.n('pure') >= 50 &&
        u.n('pure') >= 50 &&
        u.n('pureLen') * old.n('pure') >= 2 * old.n('pureLen') * u.n('pure')
      )
        hit('P126', u.n('pureLen') / u.n('pure'))
      if (
        old &&
        old.laugh.total() >= 50 &&
        u.laugh.total() >= 50 &&
        old.laugh.winner() === 'ha' &&
        u.laugh.winner() === '5'
      )
        hit('P223', u.laugh.n('5'))
    }
    const words = yr.person.map((u) => wordSet(u.quarters))
    if (
      Math.min(...texts) >= 1000 &&
      words.every((w) => w.top(20).length === 20) &&
      words[0].top(20).filter((w) => words[1].top(20).includes(w)).length >= 15
    )
      win('M084')
    if (prev) {
      const [x, z] = prev.person
      if (
        [x, z, a, b].every((t) => t.emoji.total() >= 100 && t.emoji.winner()) &&
        x.emoji.winner() !== z.emoji.winner() &&
        x.emoji.winner() === b.emoji.winner() &&
        z.emoji.winner() === a.emoji.winner()
      )
        win('M093')
      const history = people.map((p) => wordSet(years.slice(0, index).flatMap((t) => t.person[p].quarters)))
      if (
        Array.from(words[0]).filter(
          ([k, c]) => c >= 10 && words[1].n(k) >= 10 && !(history[0].has(k) && history[1].has(k))
        ).length >= 10
      )
        win('Y016')
    }
    const halvesStats = [0, 2].map((i) => {
      const periods = yr.person.map((u) => u.quarters.slice(i, i + 2))
      const totals = (k: string) => periods.map((v) => v[0].n(k) + v[1].n(k))
      const n = totals('texts'),
        cs = totals('chars'),
        em = totals('emojis')
      const [x, z] = periods.map((v) => wordSet(v).top(20))
      return {
        n: Math.min(...n),
        words: Math.min(x.length, z.length),
        shared: x.filter((w) => z.includes(w)).length,
        gap: Math.abs(cs[0] / n[0] - cs[1] / n[1]),
        diff: Math.abs(em[0] / n[0] - em[1] / n[1]),
        we: totals('we').reduce((a, b) => a + b),
        pronouns: totals('pronouns').reduce((a, b) => a + b),
      }
    })
    const [h, k] = halvesStats
    if (h.pronouns >= 200 && k.pronouns >= 200 && h.we >= 10 && k.we * h.pronouns >= 2 * h.we * k.pronouns)
      win('M114', k.we)
    if (Math.min(h.n, k.n) >= 1000 && Math.min(h.words, k.words) === 20) {
      if (k.shared >= h.shared + 5) win('M031', k.shared - h.shared)
      if (k.shared > h.shared && k.gap < h.gap && k.diff < h.diff) win('M036')
    }
    if (
      [a, b].every((x) => x.sweets.total() >= 20) &&
      new Set([a.sweets.winner(), b.sweets.winner()]).has('全糖') &&
      [a, b].some((x) => x.sweets.winner() === '無糖')
    )
      win('M120')
    if (
      a.bop.n(a.bop.winner()) >= 100 &&
      b.bop.n(b.bop.winner()) >= 100 &&
      a.bop.winner() &&
      a.bop.winner() === b.bop.winner()
    )
      win('M123')
    if ([a, b].every((t) => t.tails.total() >= 100) && tops(a.tails, 5) && tops(a.tails, 5) === tops(b.tails, 5))
      win('M129')
    if (
      [a, b].every((t) => t.asian.total() >= 100 && t.asian.top(3).length === 3) &&
      a.asian.top(3).join() === b.asian.top(3).join()
    )
      win('M136')
    for (const [id, x, z] of [
      ['M140', a.drinks, b.drinks],
      ['M145', a.coffee, b.coffee],
    ] as const)
      if (
        x.total() >= 20 &&
        z.total() >= 20 &&
        x.winner() &&
        z.winner() &&
        x.winner() !== z.winner() &&
        (id === 'M145' || [x.winner(), z.winner()].sort().join() === 'kopi,teh')
      )
        win(id)
    if (
      [a, b].every((t) => t.n('latin') >= 100) &&
      people.some(
        (p) =>
          yr.person[p].n('caps') >= 0.8 * yr.person[p].n('latin') &&
          yr.person[1 - p].n('lower') >= 0.8 * yr.person[1 - p].n('latin')
      )
    )
      win('M144')
    if ([a, b].every((t) => t.laugh.total() >= 200 && share(t.laugh) >= 0.5) && a.laugh.winner() !== b.laugh.winner())
      win('M154')
    if (index >= 2) {
      const last = years.slice(index - 2, index + 1)
      if (last.every((v, i) => full(v) && v.y === y - 2 + i)) {
        if (
          months.some((_, i) =>
            last.every((v) => {
              const d = v.days.filter((x) => x.dual)
              return d.length >= 5 && d.filter((x) => calendar(x.day).getUTCMonth() === i).length >= d.length * 0.8
            })
          )
        )
          win('C130')
        if (last.every((v) => v.days.filter((d) => d.dual).length >= 1 && v.days.filter((d) => d.dual).length <= 3))
          win('C070')
        if (last.every((v) => v.flags.n('dualSegments') === 1)) win('C129')
        const slots = last.map((v) =>
          v.days
            .filter((d) => d.flags.n('return'))
            .map((d) => {
              const date = calendar(d.day)
              return dateKey(2001, date.getUTCMonth() + 1, date.getUTCDate()) - dateKey(2001, 1, 1)
            })
        )
        if (slots.flat().some((start) => slots.every((list) => list.some((d) => (365 + d - start) % 365 < 7))))
          win('C131')
        if (
          last.every((v, i) =>
            Array.from(v.person[0].types).some(
              (t) =>
                v.person[1].types.has(t) &&
                !years.slice(0, index - 2 + i).some((o) => o.person[0].types.has(t) && o.person[1].types.has(t))
            )
          )
        )
          win('C124')
      }
    }
    if (index >= 5) {
      const last = years.slice(index - 5, index)
      if (
        last.every((v, i) => full(v) && v.y === y - 5 + i && v.days.some((d) => d.dual)) &&
        n > last.reduce((s, v) => s + v.days.reduce((r, d) => r + d.total, 0), 0)
      )
        win('C126', n)
    }
  }
}
