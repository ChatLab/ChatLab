import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import Database from 'better-sqlite3'
import type { DatabaseAdapter, PreparedStatement, RunResult } from '../../interfaces'
import { getBrowserWordFrequency } from '../browser-word-frequency'

class StatementAdapter implements PreparedStatement {
  readonly?: boolean

  constructor(private readonly statement: Database.Statement) {
    this.readonly = statement.readonly
  }

  get(...params: unknown[]) {
    return this.statement.get(...params) as Record<string, unknown> | undefined
  }

  all(...params: unknown[]) {
    return this.statement.all(...params) as Record<string, unknown>[]
  }

  run(...params: unknown[]): RunResult {
    const result = this.statement.run(...params)
    return { changes: result.changes, lastInsertRowid: result.lastInsertRowid }
  }
}

class SqliteAdapter implements DatabaseAdapter {
  constructor(private readonly database: Database.Database) {}

  exec(sql: string) {
    this.database.exec(sql)
  }

  prepare(sql: string) {
    return new StatementAdapter(this.database.prepare(sql))
  }

  transaction<T>(fn: () => T): T {
    return this.database.transaction(fn)()
  }

  pragma(pragma: string) {
    return this.database.pragma(pragma)
  }

  close() {
    this.database.close()
  }
}

describe('getBrowserWordFrequency', () => {
  let raw: Database.Database
  let database: SqliteAdapter

  beforeEach(() => {
    raw = new Database(':memory:')
    raw.exec(`
      CREATE TABLE member (
        id INTEGER PRIMARY KEY,
        platform_id TEXT,
        account_name TEXT,
        group_nickname TEXT
      );
      CREATE TABLE message (
        id INTEGER PRIMARY KEY,
        sender_id INTEGER,
        ts INTEGER,
        type INTEGER,
        content TEXT
      );
      INSERT INTO member (id, platform_id, account_name) VALUES
        (1, 'alice', 'Alice'),
        (2, 'bob', 'Bob'),
        (99, 'system', '系统消息');
      INSERT INTO message (id, sender_id, ts, type, content) VALUES
        (1, 1, 100, 0, 'hello project hello'),
        (2, 2, 200, 0, 'hello project'),
        (3, 1, 300, 0, 'hello private'),
        (4, 1, 400, 1, '[Image]'),
        (5, 99, 500, 0, 'hello system');
    `)
    database = new SqliteAdapter(raw)
  })

  afterEach(() => raw.close())

  it('counts whole emoji in annual text per sender, preserving ties and excluding stickers and other years', () => {
    const add = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, ?, ?)')
    const family = '👩‍👩‍👧‍👦'
    add.run(1, 599, 0, '🎉🎉🎉')
    add.run(1, 600, 0, '周末 ' + family + family + ' 👍🏾')
    add.run(2, 610, 0, '🇯🇵🇯🇵')
    add.run(2, 620, 0, '👍🏾👍🏾')
    add.run(2, 630, 5, '🎉🎉🎉🎉')
    add.run(99, 640, 0, '🎉')
    add.run(1, 651, 0, '🎉🎉🎉')
    const params = { sessionId: 's', locale: 'zh-CN' as const, timeFilter: { startTs: 600, endTs: 650 } }
    const { report } = getBrowserWordFrequency(database, params, { includeMonthlyTopics: true, includeEmoji: true })
    assert.deepEqual(report?.emoji, {
      distinct: 3,
      favorites: {
        1: { symbol: family, count: 2, tied: false },
        2: { symbol: '🇯🇵', count: 2, tied: true },
      },
    })
    assert.equal(getBrowserWordFrequency(database, params, { includeMonthlyTopics: true }).report?.emoji, undefined)
  })

  it('intersects the two actual word lists before display limits and uses the same exclusions and member order', () => {
    const insert = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, ?)')
    const params = {
      sessionId: 's',
      locale: 'en-US' as const,
      timeFilter: { startTs: 600 },
      topN: 1,
      excludeWords: ['PRIVATE'],
    }
    const pair = { includeMonthlyTopics: true, reportPair: [2, 1] }
    for (const [id, size] of [
      [1, 19],
      [2, 12],
    ]) {
      const solo = Array.from({ length: size - 3 }, (_, i) => 'speaker' + id + 'word' + i)
      const text = [...solo, 'cameras', 'weekend', 'cinema', 'private'].join(' ')
      insert.run(id, 600 + id, text + ' ' + text + ' ' + (id === 1 ? 'cinema' : ''))
    }
    insert.run(1, 650, 'violet '.repeat(8))
    const result = getBrowserWordFrequency(database, params, pair)
    assert.equal(result.words[0].word, 'violet')
    const shared = result.report?.dictionary
    assert.deepEqual(shared?.sizes, [12, 20])
    assert.equal(shared?.overlap, 3)
    assert.equal(shared?.word, 'cinema')
    assert.deepEqual(shared?.counts, [2, 3])
    assert.equal(
      shared?.months.reduce((sum, n) => sum + n, 0),
      5
    )
    for (const id of [1, 2]) {
      const list = Array.from({ length: 105 }, (_, i) => 'common' + i).join(' ')
      insert.run(id, 700, (list + ' ').repeat(5))
    }
    const full = getBrowserWordFrequency(database, params, pair).report?.dictionary
    assert.deepEqual(full?.sizes, [100, 100])
    // Only Alice's list still contains "violet", which pushes out the 100th common word.
    assert.equal(full?.overlap, 99)
  })

  it('keeps exact short replies separate from longer messages and returns only references before reveal', () => {
    const insert = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, ?)')
    for (let i = 0; i < 4; i++) {
      insert.run(1, 600 + i, i === 3 ? '我马上到' : '马上到')
      insert.run(2, 610 + i, '这合理吗？')
      insert.run(1, 620 + i, '好的！')
      insert.run(2, 630 + i, '[图片]')
      for (const id of [1, 2]) insert.run(id, 640 + i, '下楼吃饭')
    }
    const params = { sessionId: 's', locale: 'zh-CN' as const, timeFilter: { startTs: 600 } }
    const { report } = getBrowserWordFrequency(database, params, { includeMonthlyTopics: true, reportPair: [2, 1] })
    const habit = report?.habit
    assert.equal(habit?.kind, 'phrases')
    assert.deepEqual(
      habit.items.map((x) => x.count),
      [4, 3]
    )
    assert.deepEqual(
      habit.items.map((x) => x.length),
      [5, 3]
    )
    assert.deepEqual(
      habit.items.map((x) => x.award),
      ['P250', undefined]
    )
    assert.ok(!JSON.stringify(habit).includes('马上到'))
    assert.equal(getBrowserWordFrequency(database, params, { includeMonthlyTopics: true }).report?.habit, undefined)
  })

  it('uses distinct final particles after punctuation when the only repeated messages are shared or generic', () => {
    const insert = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, ?)')
    const read = () =>
      getBrowserWordFrequency(
        database,
        { sessionId: 's', locale: 'zh-CN', timeFilter: { startTs: 600 } },
        { includeMonthlyTopics: true, reportPair: [1, 2] }
      ).report?.habit
    for (let i = 0; i < 4; i++) {
      insert.run(1, 600, '哈哈哈')
      insert.run(2, 601, '晚安！')
    }
    assert.equal(read(), undefined)
    for (const start of ['已经到了', '我们出发', '下次再见']) {
      insert.run(1, 610, start + '啦～！')
      insert.run(2, 611, start + '呀。')
    }
    insert.run(1, 613, '啦在开头')
    assert.deepEqual(read(), {
      kind: 'endings',
      items: [
        { ending: '啦', count: 3 },
        { ending: '呀', count: 3 },
      ],
    })
  })

  it('keeps the word cloud available without presenting untagged Chinese tokens as monthly topics', () => {
    raw.exec("INSERT INTO message (sender_id, ts, type, content) VALUES (1, 600, 0, '好啊 好啊 胶卷 胶卷')")
    const result = getBrowserWordFrequency(
      database,
      { sessionId: 's', locale: 'zh-CN', timeFilter: { startTs: 600 } },
      { includeMonthlyTopics: true }
    )
    assert.ok(result.words.some(({ word }) => word === '胶卷'))
    assert.equal(result.monthlyTopics, undefined)
  })

  it('uses the topic POS filter and ranks local months independently of the annual totals', () => {
    const startTs = new Date(2026, 0, 1).getTime() / 1000
    const february = new Date(2026, 1, 1).getTime() / 1000
    const insert = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (1, ?, 0, ?)')
    insert.run(startTs - 1, '跨年 跨年')
    insert.run(startTs, '起来 胶卷 天气')
    insert.run(february - 1, '起来 胶卷')
    insert.run(february, '起来 花市 天气')
    insert.run(february + 1, '起来 花市')
    const jieba = {
      tag: (text: string) => text.split(' ').map((word) => ({ word, tag: word === '起来' ? 'v' : 'n' })),
      cut: (text: string) => text.split(' '),
    }
    const result = getBrowserWordFrequency(
      database,
      { sessionId: 's', locale: 'zh-CN', timeFilter: { startTs }, posFilterMode: 'custom', customPosTags: ['n'] },
      { jieba, includeMonthlyTopics: true }
    )
    assert.deepEqual(result.monthlyTopics?.slice(0, 3), [['胶卷'], ['花市'], []])
    assert.deepEqual(
      new Map(result.words.map(({ word, count }) => [word, count])),
      new Map([
        ['胶卷', 2],
        ['天气', 2],
        ['花市', 2],
      ])
    )
    assert.equal(result.posTagStats?.find((item) => item.tag === 'v')?.count, 4)
  })

  it('separates shared night greetings and monthly speaker counts from repeated messages by one person', () => {
    const startTs = new Date(2026, 0, 1).getTime() / 1000
    const add = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, ?)')
    const midnight = new Date(2026, 1, 1).getTime() / 1000
    add.run(1, midnight - 600, 'Good night!')
    add.run(1, midnight - 20, 'good night')
    add.run(2, midnight + 20, '晚安。')
    add.run(1, midnight + 86400, '晚安')
    add.run(1, midnight + 86401, '晚安')
    add.run(1, midnight + 86402, 'concert concert')
    add.run(2, midnight + 86403, 'concert')
    add.run(2, midnight + 86400, 'first')
    const result = getBrowserWordFrequency(
      database,
      { sessionId: 's', locale: 'en-US', timeFilter: { startTs }, enableStopwords: false },
      { includeMonthlyTopics: true }
    )
    assert.deepEqual(result.report?.nightReply, [midnight - 20, midnight + 20])
    assert.deepEqual(result.report?.mutualNights.flat(), [31])
    assert.deepEqual(result.report?.mutualNights[0], [31])
    assert.deepEqual(
      result.report?.months[1].find((t) => t.word === 'concert'),
      { word: 'concert', count: 3, firstCount: 2 }
    )
    assert.equal(result.report?.firstId, 1)
    assert.deepEqual(result.report?.openings, { 1: 1, 2: 1 })
  })

  it('uses the first mutual greeting per day or noon-to-noon night, without inferring a shared calendar date or a winner from a tie', () => {
    const midnight = new Date(2024, 1, 1).getTime() / 1000
    const add = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, ?)')
    const read = () =>
      getBrowserWordFrequency(
        database,
        {
          sessionId: 's',
          locale: 'zh-CN',
          timeFilter: { startTs: midnight - 86400 },
        },
        { includeMonthlyTopics: true }
      ).report
    add.run(1, midnight - 54000, '早安！')
    add.run(1, midnight - 53200, '早晨')
    add.run(2, midnight - 53100, 'good morning')
    add.run(2, midnight - 60, '晚安')
    add.run(1, midnight + 60, '晚安')
    add.run(1, midnight + 61, '晚安啦')
    add.run(2, midnight + 28800, '早安')
    add.run(1, midnight + 28800, '早安')
    add.run(1, midnight + 30000, '早上好')
    add.run(1, midnight + 86400 + 27000, '早安')
    const report = read()
    assert.deepEqual(report?.mutualMornings.slice(0, 2), [[31], [1]])
    assert.deepEqual(report?.morningFirst, { 1: 1 })
    assert.deepEqual(report?.nightFirst, { 2: 1 })
    assert.equal(report?.bothGreetings, undefined)
    add.run(2, midnight + 80000, '晚安')
    add.run(1, midnight + 80000, '晚安')
    const withTie = read()
    assert.deepEqual(withTie?.nightFirst, { 2: 1 })
    assert.equal(withTie?.bothGreetings, '2024-02-01')
    assert.deepEqual(withTie?.nightReply, [midnight - 60, midnight + 60])
  })

  it('does not illustrate a night scene with daytime greetings or drop words that fell below a monthly cutoff', () => {
    const startTs = new Date(2026, 0, 1, 13).getTime() / 1000
    const add = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, ?)')
    add.run(1, startTs, '晚安')
    add.run(2, startTs + 65, '晚安')
    add.run(1, startTs + 66, 'concert')
    add.run(2, new Date(2026, 1, 1, 13).getTime() / 1000, 'concert')
    const read = () =>
      getBrowserWordFrequency(
        database,
        { sessionId: 's', locale: 'en-US', timeFilter: { startTs }, enableStopwords: false },
        { includeMonthlyTopics: true }
      )
    assert.equal(read().report?.nightReply, undefined)
    const night = startTs + 10 * 3600
    add.run(2, night, '晚安')
    add.run(1, night + 120, '晚安')
    const result = read()
    assert.deepEqual(result.report?.nightReply, [night, night + 120])
    assert.deepEqual(result.report?.wordMonths[result.words.findIndex((w) => w.word === 'concert')].slice(0, 2), [1, 1])
  })

  it('selects distinct, timed peak-day words from the filtered text stream and counts only the overlap with the longest exchange', () => {
    const start = new Date(2026, 1, 2).getTime() / 1000
    const add = raw.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, ?, ?)')
    add.run(2, start - 600, 0, 'yesterday yesterday')
    add.run(1, start, 0, 'train train private private private')
    add.run(2, start + 1800, 0, 'train')
    add.run(1, start + 3601, 0, 'train')
    add.run(1, start + 43200, 0, 'train train train hotel hotel')
    add.run(1, start + 72000, 1, 'photo photo')
    add.run(2, start + 73000, 0, 'luggage luggage')
    add.run(1, start + 86400, 0, 'tomorrow tomorrow')
    const params = { sessionId: 's', locale: 'en-US' as const, excludeWords: ['private'] }
    const read = () =>
      getBrowserWordFrequency(database, params, { includeMonthlyTopics: true, peakDate: '2026-02-02' }).report
    assert.deepEqual(read()?.peakTopics, [
      { word: 'train', ts: start, count: 4 },
      { word: 'hotel', ts: start + 43200, count: 2 },
      { word: 'luggage', ts: start + 73000, count: 2 },
    ])
    assert.equal(read()?.peakOverlap, 2)
    for (let i = 0; i < 4; i++) add.run(1 + (i % 2), start + 90000 + i * 1000, 0, 'later')
    assert.equal(read()?.peakOverlap, 0)
  })

  it('keeps a two-speaker exchange together across midnight but breaks after a 30-minute silence', () => {
    const add = raw.prepare("INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, 0, 'hi')")
    const start = new Date(2026, 1, 1, 23, 50).getTime() / 1000
    const read = () =>
      getBrowserWordFrequency(
        database,
        { sessionId: 's', locale: 'en-US', timeFilter: { startTs: start } },
        { includeMonthlyTopics: true }
      ).report?.conversation
    for (const offset of [7200, 8100, 9500, 11200]) add.run(1, start + offset)
    assert.equal(read(), undefined)
    add.run(2, start + 1800)
    add.run(1, start)
    add.run(1, start + 1801)
    add.run(2, start + 3602)
    assert.deepEqual(read(), { startTs: start, endTs: start + 1801, count: 3 })
  })

  it('segments browser-safe text and preserves filters without Node NLP dependencies', () => {
    const result = getBrowserWordFrequency(database, {
      sessionId: 'session-one',
      locale: 'en-US',
      topN: 10,
      minCount: 2,
      posFilterMode: 'all',
      enableStopwords: false,
    })

    assert.deepEqual(result.words, [
      { word: 'hello', count: 4, percentage: 66.67 },
      { word: 'project', count: 2, percentage: 33.33 },
    ])
    assert.equal(result.totalMessages, 3)
    assert.equal(result.totalWords, 6)
    assert.equal(result.uniqueWords, 2)
  })

  it('keeps post-minCount totals when topN truncates the displayed words', () => {
    const result = getBrowserWordFrequency(database, {
      sessionId: 'session-one',
      locale: 'en-US',
      topN: 1,
      minCount: 2,
      posFilterMode: 'all',
      enableStopwords: false,
    })

    assert.deepEqual(result.words, [{ word: 'hello', count: 4, percentage: 100 }])
    assert.equal(result.totalWords, 6)
    assert.equal(result.uniqueWords, 2)
  })

  it('keeps voice transcription words but removes the duration label', () => {
    const insert = raw.prepare('INSERT INTO message (id, sender_id, ts, type, content) VALUES (?, ?, ?, ?, ?)')
    insert.run(6, 1, 600, 0, '[Voice 3s] sample transcript')
    insert.run(7, 1, 700, 0, '[Voice 3s] sample transcript')

    const result = getBrowserWordFrequency(database, {
      sessionId: 'session-one',
      locale: 'en-US',
      topN: 20,
      minCount: 2,
      posFilterMode: 'all',
      enableStopwords: false,
    })

    const words = result.words.map((word) => word.word)
    assert.ok(words.includes('sample'))
    assert.ok(!words.includes('voice'))
  })

  it('excludes explicit system notifications from word frequency', () => {
    const insert = raw.prepare('INSERT INTO message (id, sender_id, ts, type, content) VALUES (?, ?, ?, ?, ?)')
    insert.run(8, 1, 800, 0, '[系统] 对方赞了你分享的 systemnoise')
    insert.run(9, 1, 900, 0, '[系统] 对方赞了你分享的 systemnoise')
    insert.run(10, 1, 1000, 5, '[强壮]')
    insert.run(11, 1, 1100, 0, '[分享内容] share_noise')
    insert.run(12, 1, 1200, 0, '[分享内容] share_noise')

    const result = getBrowserWordFrequency(database, {
      sessionId: 'session-one',
      locale: 'en-US',
      topN: 20,
      minCount: 1,
      posFilterMode: 'all',
      enableStopwords: false,
    })

    const words = result.words.map((word) => word.word)
    assert.ok(!words.includes('systemnoise'))
    assert.ok(!words.includes('share_noise'))
    assert.equal(result.totalMessages, 4)
  })

  it('treats Douyin emoji codes as emoji instead of words', () => {
    const insert = raw.prepare('INSERT INTO message (id, sender_id, ts, type, content) VALUES (?, ?, ?, ?, ?)')
    insert.run(13, 1, 1300, 0, '[kisskiss]')
    insert.run(14, 1, 1400, 5, '[V5]')

    const result = getBrowserWordFrequency(database, {
      sessionId: 'session-one',
      locale: 'en-US',
      topN: 20,
      minCount: 1,
      posFilterMode: 'all',
      enableStopwords: false,
    })

    const words = result.words.map((word) => word.word)
    assert.ok(!words.includes('kisskiss'))
    assert.ok(!words.includes('v5'))
    assert.equal(result.totalMessages, 5)
  })

  it('applies member, time, excluded-word, and excluded-message filters', () => {
    const result = getBrowserWordFrequency(database, {
      sessionId: 'session-one',
      locale: 'en-US',
      memberId: 1,
      timeFilter: { endTs: 300 },
      topN: 10,
      minCount: 1,
      posFilterMode: 'all',
      enableStopwords: false,
      excludeWords: ['private'],
      excludeKeywords: ['project'],
    })

    assert.deepEqual(result.words, [{ word: 'hello', count: 1, percentage: 100 }])
    assert.equal(result.totalMessages, 1)
    assert.equal(result.totalWords, 1)
    assert.equal(result.uniqueWords, 1)
  })
})
