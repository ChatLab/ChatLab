import { type Day, type Year, type Ledger, dateKey, calendar, addMonths, people, weekday, week } from './model'

const allHours = (1 << 24) - 1
const mask = (a: number, b: number) => (1 << b) - (1 << a)
const lunar = new Intl.DateTimeFormat('en-u-ca-chinese', {
  month: 'numeric',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})
function lunarDate(d: number) {
  if (lunar.resolvedOptions().calendar !== 'chinese') return ''
  const v = Object.fromEntries(lunar.formatToParts(calendar(d)).map((x) => [x.type, x.value]))
  return v.relatedYear ? v.relatedYear + '/' + v.month + '/' + v.day : ''
}
export function calendarRules(book: Ledger, years: Year[], days: Day[], first: number) {
  const consecutive = new Map<string, [number, number]>()
  const prevDays: Day[] = []
  const dual = days.filter((d) => d.dual)
  const start = dual[0]?.day
  const byDay = new Map(days.map((d) => [d.day, d]))
  const nights = new Map<number, number>()
  const imageMonths = new Map<number, number>()
  const holidays = new Map<number, Set<string>>()
  const rituals = new Map<string, number>()
  let fullMoonRun = 0,
    lastMoon = -Infinity
  let seenHours = 0,
    short = 0,
    previous: Day | undefined
  let returns = 0,
    validReturns = true
  let saturday = 0
  const sundays = new Map<number, Day[]>()
  for (const d of days) {
    const day = d.day
    const date = calendar(day),
      y = date.getUTCFullYear(),
      m = date.getUTCMonth() + 1,
      j = date.getUTCDate(),
      month = y * 12 + m
    const w = weekday(day),
      b = d.hours[0] & d.hours[1],
      n = d.total
    const win = (id: string, value = 1, p = -1) => book.win(id, day, p, value)
    const streak = (id: string, key: number, goal: number, step = 1, p = -1, role = p) => {
      const k = id + '/' + role
      const old = consecutive.get(k)
      if (old?.[0] === key) return
      const value = old && old[0] + step === key ? old[1] + 1 : 1
      consecutive.set(k, [key, value])
      if (value >= goal) win(id, value, p)
    }
    const local = (a: number, z: number) => d.hours.every((x) => !!(x & mask(a, z)))
    const fmt = String(y) + String(m).padStart(2, '0') + String(j).padStart(2, '0')
    const yesterday = byDay.get(day - 1)
    const [ly, lm, ld] = lunarDate(day).split('/')
    const holiday =
      (
        { '1/1': 'new', '2/14': 'valentine', '10/31': 'halloween', '12/25': 'christmas', '12/31': 'eve' } as Record<
          string,
          string
        >
      )[m + '/' + j] ||
      (
        { '1/1': 'spring', '1/15': 'lantern', '5/5': 'dragon', '7/7': 'seventh', '8/15': 'moon' } as Record<
          string,
          string
        >
      )[lm + '/' + ld]
    const bucket = week(day)
    if (!sundays.has(bucket)) sundays.set(bucket, [])
    sundays.get(bucket)!.push(d)
    if (yesterday) {
      if (d.firstMinute >= 0 && yesterday.lastMinute === 1 - d.firstMinute) win('M039')
      if (m === 1 && j === 1) {
        if (d.start.every(Boolean) && yesterday.end.every(Boolean)) {
          const award = win('C056')
          if (book.moments?.startDay === day)
            book.moments.newYear ??= {
              kind: 'windows',
              before: yesterday.end,
              after: d.start,
              medal: award.day === day,
            }
        }
        for (const p of people) if (d.flags.n('zero' + p) && yesterday.flags.n('last' + p)) win('H031', 1, p)
      }
      if (j === 1 && d.earlyFirst >= 0 && yesterday.last >= 0 && d.earlyFirst !== yesterday.last)
        streak('M040', month, 3)
      if (yesterday.hours.every((x) => (x & mask(22, 24)) === mask(22, 24)) && (b & 63) === 63) win('H026')
    }
    for (const p of people) {
      if (d.flags.n('dawn' + p) > 500) win('H021', d.flags.n('dawn' + p), p)
      if (d.images[p]) streak('P059', day, 30, 1, p)
    }
    if (d.night >= 0) nights.set(day, d.night)
    if (d.flags.has('afterBreak')) {
      validReturns &&= d.dual && d.total >= 50
      if (++returns >= 5 && validReturns) win('C071', returns)
    }
    for (const p of people)
      if (d.images[p]) {
        const mask = (imageMonths.get(month) ?? 0) | (1 << p)
        imageMonths.set(month, mask)
        if (mask === 3) book.collect('C072', day, -1, 12, month)
      }
    if (d.flags.n('grill0') || d.flags.n('grill1')) {
      for (let offset = -3; offset <= 3; offset++) {
        const moon = lunarDate(day + offset)
        if (moon.endsWith('/8/15')) {
          for (const p of people) if (d.flags.n('grill' + p)) rituals.set(moon, (rituals.get(moon) ?? 0) | (1 << p))
          if (rituals.get(moon) === 3) win('C169')
        }
      }
    }
    if (lm === '1' && Number(ld) <= 15) {
      for (const p of people) if (d.flags.n('fish' + p)) rituals.set(ly, (rituals.get(ly) ?? 0) | (1 << p))
      if (rituals.get(ly) === 3) win('C170')
    }
    if (!d.dual) continue
    if (holiday) {
      const set = holidays.get(y) ?? new Set()
      set.add(holiday)
      holidays.set(y, set)
      if (set.size >= 5) win('M027', set.size)
    }
    if (ly) {
      book.collect('C144', day, -1, 12, Number(ly) % 12)
      if (ld === '15' && local(18, 24)) {
        fullMoonRun = day - lastMoon === 29 || day - lastMoon === 30 ? fullMoonRun + 1 : 1
        lastMoon = day
        if (fullMoonRun >= 12) win('C141', fullMoonRun)
      }
      if ((lm === '1' && Number(ld) <= 7) || (lm === '12' && Number(ld) >= 29 && lunarDate(day + 1).endsWith('/1/1')))
        streak('C057', Number(ly) + (lm === '12' ? 1 : 0), 3)
    }
    const idx = prevDays.push(d)
    for (const [i, goal] of [3, 7, 10, 30, 90, 100, 180, 365, 730, 1000].entries())
      streak('C' + String(i + 1).padStart(3, '0'), day, goal)
    for (const [i, goal] of [1, 30, 100, 365, 1000, 2000].entries()) if (idx >= goal) win('C0' + (11 + i), idx)
    for (const [i, goal] of [1, 6, 12, 36, 60, 84, 120].entries())
      if (day >= addMonths(start, goal)) win('C0' + (30 + i), goal)
    for (const [i, goal] of [100, 500, 1000, 3000].entries())
      if (n > goal && Math.min(...d.n) >= 10) win('C0' + (37 + i), n)
    for (const [i, goal] of [4, 13, 26, 52].entries()) streak('C0' + (58 + i), bucket, goal, 7)
    if (d.flags.n('reopen') >= 12) win('C046', d.flags.n('reopen') - 1)
    if (local(6, 9)) book.count('C047', day, -1, 30)
    if (local(0, 3)) book.count('C048', day, -1, 30)
    if (local(3, 5)) book.count('C049', day, -1, 10)
    if (local(0, 8) && local(23, 24)) win('C050')
    if (local(4, 5)) win('C051')
    seenHours |= b
    if (seenHours === allHours) win('C052', 24)
    if (w >= 6) streak('C053', bucket, 10, 7)
    const season = 'season' + y
    const seasons = (rituals.get(season) ?? 0) | (1 << Math.floor((m % 12) / 3))
    rituals.set(season, seasons)
    if (seasons === 15) win('C054')
    streak('C055', month, 12)
    if (j === 1) streak('C063', month, 3)
    if (day === dateKey(y, m + 1, 0)) streak('C062', month, 3)
    for (let h = 0; h < 24; h++)
      if (b & (1 << h)) {
        const k = 'slot' + w + '/' + h
        const old = consecutive.get(k)
        const v = old && old[0] + 7 === day ? old[1] + 1 : 1
        consecutive.set(k, [day, v])
        if (v >= 8) win('C064', v)
      }
    if (n >= 100) book.collect('C065', day, -1, 7, w)
    if (w === 7 && local(20, 24)) book.count('C067', day, -1, 12)
    if (d.noonOnly && day > first && day < book.until) book.count('C068', day, -1, 30)
    if (d.images.every(Boolean)) {
      book.count('M018', day, -1, 100)
    }
    if (n <= 5 && day < book.until && ++short >= 100) win('C073', short)
    if (d.chars.every((x) => x >= 100)) streak('C074', day, 30)
    if (d.sameSegmentGap >= 600 && Number.isFinite(d.sameSegmentGap) && day < book.until) streak('C075', day, 7)
    for (const p of people)
      if (!(d.hours[p] & ~mask(6, 18)) && !(d.hours[1 - p] & mask(6, 18))) {
        const k = 'shifts' + p,
          old = consecutive.get(k)
        const v = old && old[0] + 1 === day ? old[1] + 1 : 1
        consecutive.set(k, [day, v])
        if (v >= 7) win('C076', v)
      }
    if (day > start && calendar(start).toISOString().slice(5, 10) === fmt.slice(4, 6) + '-' + fmt.slice(6)) win('C081')
    if (byDay.get(dateKey(y - 10, m, j))?.dual && calendar(dateKey(y - 10, m, j)).getUTCDate() === j) win('C121')
    if (day - start === 999 && local(5, 10)) win('C122')
    if (idx === 100 && prevDays.filter((v) => v.total > dual[0].total).length <= 4) win('C127', dual[0].total)
    if (day > first && d.early.some((v, p) => v >= 20 && !d.early[1 - p] && d.firstSeven === 1 - p))
      book.count('C136', day, -1, 5)
    if (n >= 10 && d.links.every(Boolean) && (d.links[0] + d.links[1]) * 10 >= 7 * n) book.count('C167', day, -1, 30)
    if (d.earlyFirst >= 0) {
      book.count('P007', day, d.earlyFirst, 100)
      streak('P009', day, 30, 1, d.earlyFirst)
    }
    if (day < book.until && d.last >= 0) book.count('P008', day, d.last, 100)
    if (d.flags.n('firstPhoto')) book.count('P241', day, d.earlyFirst, 30)
    if (d.greeting >= 0 && nights.get(day) === 1 - d.greeting) streak('M042', day, 7, 1, -1, d.greeting)
    if (d.flags.n('morning') === 3) {
      book.count('M020', day, -1, 30)
      if (d.flags.n('night') === 3) win('M022')
    }
    if (day < book.until && Math.min(...d.n) >= 10 && d.turns >= 3 && d.shortest >= 3600) win('M117', d.turns)
    if (day < book.until) {
      if (d.n[0] === d.n[1] && d.n[0] > 50) win('H007', d.n[0])
      if (d.n[0] === 100 && d.n[1] === 100) win('H006', 100)
      if (n === 520) win('H001', n)
      if (n === 1314) win('H002', n)
      if (n === 666) win('H003', n)
      if (d.visualOnly && n >= 20 && Math.min(...d.n) >= 5) win('H022', n)
      if (d.voiceOnly && n >= 20 && Math.min(...d.n) >= 5) win('H023', n)
      if (d.emojiOnly && Math.min(...d.n) >= 5) win('H040', n)
      if (
        yesterday?.dual &&
        yesterday.total >= 10 &&
        n >= 10 &&
        n !== yesterday.total &&
        String(n) === String(yesterday.total).split('').reverse().join('')
      )
        win('H085', n)
      for (const len of [3, 4, 5, 7, 14]) {
        const a = prevDays.slice(-len).map((v) => v.total)
        if (a.length < len || prevDays[idx - len].day !== day - len + 1) continue
        if (len === 3 && a[1] - a[0] >= 50 && a[1] - a[0] === a[2] - a[1]) win('H084', a[1] - a[0])
        if (len === 4 && a[0] >= 10 && a.every((x, i) => !i || x >= a[i - 1] * 2))
          book.win('X098', day, -1, n, undefined, a)
        if (len === 5 && a[0] === a[4] && a[1] === a[3] && new Set(a).size === 3)
          book.win('X097', day, -1, 5, undefined, a)
        if (len === 7 && a.every((x, i) => !i || x > a[i - 1])) win('C146', 7)
        if (len === 14) {
          const sum = a.reduce((x, z) => x + z)
          if (a.every((v) => v >= 30 && 10 * Math.abs(v * 14 - sum) <= sum)) win('C145', 14)
        }
      }
    }
    if (b === allHours) win('H027', 24)
    if (j === 29 && m === 2) {
      win('H029')
      if (byDay.get(dateKey(y - 4, 2, 29))?.dual) win('H030')
    }
    if (fmt === fmt.split('').reverse().join('')) win('H081')
    if (day >= first + 30 && day + 30 < book.until && n >= 100) {
      let a = 0,
        z = 0,
        count = 0
      for (let i = 1; i <= 30; i++) {
        a += byDay.get(day - i)?.total ?? 0
        z += byDay.get(day + i)?.total ?? 0
        if (byDay.get(day + i)?.dual) count++
      }
      if (a > 0 && a < 150 && z >= Math.max(300, 5 * a) && count >= 15)
        book.win('C135', day + 30, -1, n, undefined, [day])
    }
    if (
      previous &&
      day > addMonths(previous.day, 6) &&
      n > 100 &&
      Math.min(...d.n) >= 10 &&
      !days.some((x) => x.day > previous!.day && x.day < day)
    )
      win('M029', n)
    previous = d
  }
  for (const [mon, ds] of sundays) {
    if (mon < first || mon + 6 >= book.until) continue
    if (ds.length === 5 && ds.every((d) => d.dual && weekday(d.day) <= 5)) {
      saturday = consecutive.get('work')?.[0] === mon - 7 ? saturday + 1 : 1
      consecutive.set('work', [mon, saturday])
      if (saturday >= 4) book.win('C066', mon + 6, -1, saturday)
    }
    if (ds.length === 1 && ds[0].dual) {
      const k = 'once' + weekday(ds[0].day),
        old = consecutive.get(k),
        v = old?.[0] === mon - 7 ? old[1] + 1 : 1
      consecutive.set(k, [mon, v])
      if (v >= 10) book.win('X100', mon + 6, -1, v, undefined, [weekday(ds[0].day)])
    }
  }
  for (const yr of years) {
    for (let m = 1; m <= 12; m++) {
      const end = dateKey(yr.y, m + 1, 0),
        a = dateKey(yr.y, m, 1)
      if (
        end < book.until &&
        a >= first &&
        yr.days.filter((x) => x.day >= a && x.day <= end && x.dual).length === end - a + 1
      )
        book.win('C103', end, -1, end - a + 1)
    }
  }
}
