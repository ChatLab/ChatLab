import { type Ledger, type Day, dateKey, calendar } from './model'

// UTC+8 civil dates transcribed from the Hong Kong Observatory annual calendars.
// https://www.hko.gov.hk/tc/gts/time/calendar/pdf/files/2025.pdf (2020–2026, same URL pattern).
const terms: Record<number, number[]> = {
  '2020': [6, 20, 4, 19, 5, 20, 4, 19, 5, 20, 5, 21, 6, 22, 7, 22, 7, 22, 8, 23, 7, 22, 7, 21],
  '2021': [5, 20, 3, 18, 5, 20, 4, 20, 5, 21, 5, 21, 7, 22, 7, 23, 7, 23, 8, 23, 7, 22, 7, 21],
  '2022': [5, 20, 4, 19, 5, 20, 5, 20, 5, 21, 6, 21, 7, 23, 7, 23, 7, 23, 8, 23, 7, 22, 7, 22],
  '2023': [5, 20, 4, 19, 6, 21, 5, 20, 6, 21, 6, 21, 7, 23, 8, 23, 8, 23, 8, 24, 8, 22, 7, 22],
  '2024': [6, 20, 4, 19, 5, 20, 4, 19, 5, 20, 5, 21, 6, 22, 7, 22, 7, 22, 8, 23, 7, 22, 6, 21],
  '2025': [5, 20, 3, 18, 5, 20, 4, 20, 5, 21, 5, 21, 7, 22, 7, 23, 7, 23, 8, 23, 7, 22, 7, 21],
  '2026': [5, 20, 4, 18, 5, 20, 5, 20, 5, 21, 5, 21, 7, 23, 7, 23, 7, 23, 8, 23, 7, 22, 7, 22],
}
// Confirmed drawing dates, Taiwan Ministry of Finance, monthly prize announcements (2024–2026).
// https://www.dot.gov.tw/singlehtml/ch26?cntId=e315ddbaeb26468394067b361ecaddcb
const drawings = [
  [2026, 1, 25],
  [2026, 3, 25],
  [2026, 5, 25],
  [2026, 7, 25],
  [2026, 9, 25],
  [2026, 11, 25],
  [2025, 1, 25],
  [2025, 3, 25],
  [2025, 5, 25],
  [2025, 7, 25],
  [2025, 9, 25],
  [2025, 11, 25],
  [2024, 1, 25],
  [2024, 3, 25],
  [2024, 5, 25],
  [2024, 7, 25],
  [2024, 9, 25],
  [2024, 11, 25],
].map(([y, m, d]) => dateKey(y, m, d))
// An unsupported civil date is different from a supported day between terms (-1).
export function solarTerm(date: Date) {
  const year = date.getUTCFullYear(),
    month = date.getUTCMonth()
  if (new Date(year, month, date.getUTCDate(), 12).getTimezoneOffset() !== -480) return
  return terms[year]?.findIndex((v, i) => v === date.getUTCDate() && Math.floor(i / 2) === month)
}
export function localDates(book: Ledger, days: Map<number, Day>) {
  for (const [day, d] of days) {
    if (!d.dual) continue
    const index = solarTerm(calendar(day))
    if (index !== undefined && index >= 0) book.collect('C142', day, -1, 24, index)
  }
  for (const date of drawings) {
    if (new Date(date * 86400000).getTimezoneOffset() !== -480) continue
    let mask = 0
    for (const d of [date - 1, date, date + 1]) {
      mask |= days.get(d)?.flags.n('invoice') ?? 0
      if (mask === 3) {
        book.win('M127', d)
        break
      }
    }
  }
}

// Restricted Mandarin reading pairs. Never fill unknown or ambiguous characters.
const readings = new Map<string, string>()
for (const group of '在再 是市事式室試世 建件健 錯措 他她它 到道 我 你妳 明名鳴 天添 今金斤 晚碗 上 下夏 早棗 等 記計季際寄技 有友 走 昨 家加佳 吃 喝 飯 先仙 心新欣 星 客課刻 想響 請 很狠 愛礙 要 謝卸械 寫 始使 紙指 坐做座 去 趣 里裡理禮 送宋 訊迅 信 找 跟根 這 來 點典 電店 因音 帶代袋 以已蟻椅 雨語羽宇 時十實'.split(
  ' '
)) {
  for (const char of group) readings.set(char, group)
}
export function singleHomophone(text: string, after: string) {
  const han: string[] = text.match(/\p{Script=Han}/gu) ?? []
  const key = readings.get(after)
  return (
    key &&
    han.length >= 10 &&
    han.every((c) => readings.has(c)) &&
    !han.includes(after) &&
    han.filter((c) => readings.get(c) === key).length === 1
  )
}

// Require the full district-qualified restaurant branch label, never a bare neighbourhood name.
const districts =
  '中西區 灣仔區 東區 南區 油尖旺區 深水埗區 九龍城區 黃大仙區 觀塘區 葵青區 荃灣區 屯門區 元朗區 北區 大埔區 沙田區 西貢區 離島區'.split(
    ' '
  )
export function diningDistrict(t: string) {
  // Only a named restaurant with an explicit, unambiguous district branch.
  const names = districts.filter((x) => t.includes(x))
  if (names.length !== 1) return
  const shop = t.match(
    /(?:^|[「『\s])([\p{Script=Han}a-z0-9]{2,12})(?:餐廳|酒樓|茶樓|火鍋店|冰室|麵家|飯店|餐室|咖啡店)[ (（]*([\p{Script=Han}]{1,5}區)(?:分店|[)）])/u
  )
  if (shop && shop[2] === names[0] && !/這間|嗰間|那間|呢間|附近|一間/.test(shop[1])) return names[0]
  return undefined
}
