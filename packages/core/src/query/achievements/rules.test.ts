import { it } from 'node:test'
import assert from 'node:assert/strict'
import { MessageType } from '@openchatlab/shared-types'
import { Ledger, Day, Year, dateKey, normalize, type Row } from './model'
import { calendarRules } from './calendar'
import { annualRules } from './years'
import { Conversations } from './conversation'
import { Statistics } from './statistics'

const evidence = { telegram: false, whatsapp: false, seconds: false, events: true }
const start = dateKey(2024, 1, 1)
it('requires both participants on every streak day and freezes exact daily totals only after midnight', () => {
  const days = [3, 4, 5, 4, 3, 520].map((n, i) => {
    const d = new Day(start + i)
    d.n = [1, n - 1]
    return d
  })
  function ids(until: number) {
    const book = new Ledger(evidence, until)
    calendarRules(book, [], days, start)
    return new Set(book.awards().map((a) => a.id))
  }
  assert.ok(!ids(start + 5).has('H001'))
  const all = ids(start + 6)
  for (const id of ['X097', 'C001', 'H001']) assert.ok(all.has(id), id)
  days[2].n = [5, 0]
  days[4].n = [3, 0]
  const partial = ids(start + 6)
  assert.ok(!partial.has('X097') && !partial.has('C001'))
})
it('keeps annual comparisons out of incomplete years and does not pick a winner for a small lead', () => {
  const year = new Year(2024),
    day = new Day(start)
  day.n = [1200, 1001]
  year.days.push(day)
  const [a, b] = year.person
  a.add('messages', 1200)
  b.add('messages', 1001)
  const ranked = (until: number) => {
    const book = new Ledger(evidence, until)
    annualRules(book, [year], start)
    return book.awards().find((a) => a.id === 'I001')
  }
  assert.equal(ranked(year.end + 1), undefined)
  a.add('messages', 2)
  assert.equal(ranked(year.end), undefined)
  assert.equal(ranked(year.end + 1)?.person, 0)
})
function row(i: number, p: number, content: string): Row {
  return {
    id: i + 1,
    ts: new Date(2024, 0, 1, 12).getTime() / 1000 + i * 3600,
    sender_id: p,
    type: MessageType.TEXT,
    content,
    platform_message_id: null,
    reply_to_message_id: null,
  }
}
it('counts 得閒飲茶 once per conversation and requires both people to contribute', () => {
  const book = new Ledger(evidence, start + 2),
    stats = new Statistics(book),
    chats = new Conversations(book)
  for (let i = 0; i < 21; i++) {
    const p = Number(i >= 16)
    const s = [
      normalize(row(i, p, '得閒飲茶'), p, evidence),
      normalize({ ...row(i, p, '得閒飲茶'), id: 100 + i, ts: row(i, p, '').ts + 1 }, p, evidence),
    ]
    for (const m of s) stats.add(m, s[0].id)
    chats.process(s, stats.days, stats.years, start, true)
    assert.equal(
      book.awards().some((a) => a.id === 'M110'),
      i === 20
    )
  }
})
it('separates omitted media, visible emoji and long text without counting labels or URL length', () => {
  const raw = row(0, 0, '<Media omitted>')
  const wa = normalize({ ...raw, type: MessageType.IMAGE }, 0, { ...evidence, whatsapp: true })
  assert.equal(wa.kind, MessageType.OTHER)
  const text = normalize({ ...raw, content: '👨‍👩‍👧‍👦 https://example.org/' + 'x'.repeat(3000) }, 0, evidence)
  assert.equal(text.len, 1)
  assert.equal(text.emoji.length, 1)
  const tg = normalize({ ...raw, type: MessageType.IMAGE, content: '[sticker 😂]' }, 1, { ...evidence, telegram: true })
  assert.equal(tg.kind, MessageType.EMOJI)
  assert.equal(tg.len, 0)
})

it('separates the written reply from quoted text, links and song lookalikes', () => {
  const raw = {
    ...row(0, 0, '收到[引用 A：' + '字'.repeat(600) + ' https://example.org/a]'),
    type: MessageType.REPLY,
    reply_to_message_id: 'source',
  }
  const reply = normalize(raw, 0, evidence)
  assert.equal(reply.text, '收到')
  assert.equal(reply.reply, 'source')
  assert.equal(reply.links.length, 0)
  assert.ok(normalize({ ...raw, type: MessageType.TEXT }, 0, evidence).len > 600)
  const links = normalize(
    row(
      0,
      0,
      'https://open.spotify.com/not-a-song?i=123 https://music.apple.com/tw/album/title/123?i=456 https://open.spotify.com/track/' +
        'b'.repeat(22)
    ),
    0,
    evidence
  )
  assert.deepEqual(
    links.links.map((x) => x.track),
    ['', 'music.apple.com/456', 'open.spotify.com/' + 'b'.repeat(22)]
  )
})

it('distinguishes changes of case from length and real station exits from trailing letters', () => {
  const book = new Ledger(evidence, start + 2),
    stats = new Statistics(book)
  for (let i = 0; i < 30; i++) stats.add(normalize(row(i, 0, 'data出口 haha hahaha hahahaha'), 0, evidence), i)
  const ids = () => book.awards().map((x) => x.id)
  assert.ok(!ids().includes('P193') && !ids().includes('H090'))
  for (let i = 30; i < 60; i++) stats.add(normalize(row(i, 0, 'A出口 haha HaHa HAHA'), 0, evidence), i)
  assert.ok(ids().includes('P193') && ids().includes('H090'))
})

it('counts actual speaker changes, repeated multi-message turns, and only completed pairs', () => {
  function evaluate(turns: number[], dates = 1, closed = true) {
    const book = new Ledger(evidence, start + 10),
      stats = new Statistics(book),
      chats = new Conversations(book)
    for (let date = 0; date < dates; date++) {
      let i = 0
      const segment = turns.flatMap((size, k) =>
        Array.from({ length: size }, (_, j) => {
          const base = row(date * 24, k % 2, 'turn ' + k + ' part ' + j)
          return normalize({ ...base, ts: base.ts + i, id: date * 1000 + ++i }, k % 2, evidence)
        })
      )
      for (const m of segment) stats.add(m, segment[0].id)
      chats.process(segment, stats.days, stats.years, start, closed)
    }
    return book.awards()
  }
  for (const n of [49, 50, 99, 100]) {
    const ids = evaluate(Array(n + 1).fill(1)).map((a) => a.id)
    assert.equal(ids.includes('M082'), n >= 50)
    assert.equal(ids.includes('M081'), n >= 100)
  }
  const pairs = [2, 2, 3, 3, 4, 4]
  assert.ok(!evaluate(pairs, 1, false).some((a) => a.id === 'M095'))
  assert.ok(evaluate(pairs).some((a) => a.id === 'M095'))
  assert.deepEqual(evaluate(pairs, 5).find((a) => a.id === 'M085')?.detail, [6, 5])
})

it('confirms a missing phrase only after a year and 100 active days, keeping its date after a return', () => {
  const check = (active: number) => {
    const book = new Ledger(evidence, start + 500),
      stats = new Statistics(book)
    const phrase = '週末一起去爬山'
    const add = (day: number, p: number, text: string) => {
      const m = normalize(row(day * 24, p, text), p, evidence)
      stats.add(m, m.id)
    }
    for (let i = 0; i < 100; i++) add(0, i % 2, phrase)
    for (let d = 1; d <= active; d++) for (const p of [0, 1]) add(d, p, phrase + d)
    add(400, 1, phrase)
    stats.finish()
    return book.awards().find((a) => a.id === 'M103')?.day
  }
  assert.equal(check(99), undefined)
  assert.equal(check(100), start + 365)
})
