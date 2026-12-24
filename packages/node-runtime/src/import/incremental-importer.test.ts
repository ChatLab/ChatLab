import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { CHAT_DB_SCHEMA, FULL_MSG_SELECT, generateSessionIndex } from '@openchatlab/core'
import { openBetterSqliteDatabase } from '../better-sqlite3-adapter'
import { analyzeIncrementalImport, incrementalImport, type IncrementalImportDeps } from './incremental-importer'

const nativeBinding = path.resolve('apps/cli/native/better_sqlite3.node')

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-incremental-import-'))
}

function writeChatLabJsonl(filePath: string): void {
  const lines = [
    {
      _type: 'header',
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'CipherTalk Export', platform: 'wechat', type: 'private' },
    },
    {
      _type: 'member',
      platformId: 'wxid_alice',
      accountName: 'Alice',
    },
    {
      _type: 'message',
      sender: 'wxid_alice',
      accountName: 'Alice',
      timestamp: '1780330832',
      type: 0,
      content: 'hello from CipherTalk',
    },
  ]

  fs.writeFileSync(filePath, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf8')
}

function writeSystemChatLabJsonl(filePath: string): void {
  const lines = [
    {
      _type: 'header',
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'System Events', platform: 'custom', type: 'group' },
    },
    {
      _type: 'member',
      platformId: 'alice',
      accountName: 'Alice',
    },
    {
      _type: 'message',
      sender: 'alice',
      accountName: 'Alice',
      timestamp: 1780330832,
      type: 0,
      content: 'hello',
    },
    {
      _type: 'message',
      sender: 'SYSTEM',
      accountName: 'System',
      timestamp: 1780330833,
      type: 80,
      content: 'Bob joined the group',
    },
  ]

  fs.writeFileSync(filePath, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf8')
}

function writeChatLabJson(filePath: string): void {
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'ChatLab Export', platform: 'wechat', type: 'private' },
      members: [{ platformId: 'wxid_alice', accountName: 'Alice', aliases: ['Ally'] }],
      messages: [
        {
          sender: 'wxid_alice',
          accountName: 'Alice',
          timestamp: 1780330832,
          type: 0,
          content: 'hello from ChatLab',
        },
      ],
    }),
    'utf8'
  )
}

interface DedupFixtureMessage {
  timestamp?: number
  type?: number
  content?: string | null
  replyToMessageId?: string
  platformMessageId?: string
}

function writeDedupFixture(filePath: string, messages: DedupFixtureMessage[]): void {
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'Dedup Fixture', platform: 'wechat', type: 'private' },
      members: [{ platformId: 'wxid_alice', accountName: 'Alice' }],
      messages: messages.map((message) => ({
        sender: 'wxid_alice',
        accountName: 'Alice',
        timestamp: message.timestamp ?? 1780330832,
        type: message.type ?? 0,
        content: Object.hasOwn(message, 'content') ? message.content : 'same message',
        replyToMessageId: message.replyToMessageId,
        platformMessageId: message.platformMessageId,
      })),
    }),
    'utf8'
  )
}

function seedExistingMessage(dbPath: string, message: DedupFixtureMessage): void {
  const db = openBetterSqliteDatabase(dbPath, { nativeBinding })
  db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run('wxid_alice', 'Alice')
  const member = db.prepare('SELECT id FROM member WHERE platform_id = ?').get('wxid_alice') as { id: number }
  db.prepare(
    `INSERT INTO message (sender_id, ts, type, content, reply_to_message_id, platform_message_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    member.id,
    message.timestamp ?? 1780330832,
    message.type ?? 0,
    Object.hasOwn(message, 'content') ? (message.content ?? null) : 'same message',
    message.replyToMessageId ?? null,
    message.platformMessageId ?? null
  )
  db.close()
}

function seedSessionDb(dbPath: string): void {
  const db = openBetterSqliteDatabase(dbPath, { nativeBinding })
  db.exec(CHAT_DB_SCHEMA)
  db.prepare(
    `INSERT INTO meta (name, platform, type, imported_at, schema_version)
     VALUES (?, ?, ?, ?, ?)`
  ).run('Existing Session', 'wechat', 'private', 1780330000, 6)
  db.close()
}

function createDeps(dbPath: string): IncrementalImportDeps {
  return {
    openDatabase: (_sessionId, readonly = false) => openBetterSqliteDatabase(dbPath, { readonly, nativeBinding }),
    onProgress: () => {},
  }
}

interface WeFlowSideMessage {
  id: string
  ts: number
  sender: string
  content: string
  isSend: 0 | 1
}

function writeWeFlowExport(filePath: string, messages: WeFlowSideMessage[]): void {
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      weflow: { version: '1.0.0' },
      session: { wxid: 'wxid_bob', displayName: 'Bob', type: '私聊' },
      messages: messages.map((message, index) => ({
        localId: index + 1,
        platformMessageId: message.id,
        createTime: message.ts,
        type: '文本消息',
        content: message.content,
        isSend: message.isSend,
        senderUsername: message.sender,
        senderDisplayName: message.sender,
      })),
    })
  )
}

function seedOwnedSession(dbPath: string, ownerId: string, messages: WeFlowSideMessage[]): void {
  const db = openBetterSqliteDatabase(dbPath, { nativeBinding })
  db.exec(CHAT_DB_SCHEMA)
  db.prepare(
    `INSERT INTO meta (name, platform, type, owner_id, imported_at, schema_version)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run('Bob (local)', 'wechat', 'private', ownerId, 1780330000, 6)
  const memberIds = new Map<string, number>()
  for (const sender of new Set(messages.map((message) => message.sender))) {
    db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run(sender, sender)
    const row = db.prepare('SELECT id FROM member WHERE platform_id = ?').get(sender) as { id: number }
    memberIds.set(sender, row.id)
  }
  const insertMessage = db.prepare(
    `INSERT INTO message (sender_id, ts, type, content, platform_message_id) VALUES (?, ?, ?, ?, ?)`
  )
  for (const message of messages) {
    insertMessage.run(memberIds.get(message.sender)!, message.ts, 0, message.content, message.id)
  }
  db.close()
}

// The same private chat as both participants export it: identical timestamps, senders and
// content, but each exporting account numbers its platform message IDs in its own namespace.
const CROSS_SOURCE_SHARED: Array<Omit<WeFlowSideMessage, 'id'>> = [
  { ts: 1780330832, sender: 'wxid_alice', content: 'hello', isSend: 0 },
  { ts: 1780330833, sender: 'wxid_bob', content: 'hi', isSend: 1 },
  { ts: 1780330834, sender: 'wxid_alice', content: 'how are you', isSend: 0 },
]

test('imports ChatLab JSONL messages with numeric string timestamps consistently with analysis', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'cipher-talk.jsonl')
  seedSessionDb(dbPath)
  writeChatLabJsonl(filePath)

  const deps = createDeps(dbPath)

  const analysis = await analyzeIncrementalImport('session', filePath, deps)
  assert.deepEqual(analysis, {
    newMessageCount: 1,
    duplicateCount: 0,
    totalInFile: 1,
    platform: 'wechat',
  })

  const result = await incrementalImport('session', filePath, deps)
  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 1)
  assert.equal(result.batch?.writtenCount, 1)
  assert.equal(result.batch?.errorCount, 0)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const row = db.prepare('SELECT ts, content FROM message').get() as { ts: number; content: string } | undefined
  const ftsTable = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'message_fts'").get()
  db.close()

  assert.deepEqual(row, {
    ts: 1780330832,
    content: 'hello from CipherTalk',
  })
  assert.equal(ftsTable, undefined)
})

test('distinguishes a rollback from a failure updating the import timestamp after commit', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dbPath = path.join(root, 'session.db')
  const filePath = path.join(root, 'incoming.jsonl')
  seedSessionDb(dbPath)
  writeChatLabJsonl(filePath)
  const deps = createDeps(dbPath)
  const db = deps.openDatabase('session')
  t.after(() => db.close())
  db.exec(`CREATE TRIGGER abort_insert BEFORE INSERT ON message BEGIN SELECT RAISE(ABORT, 'insert failed'); END;`)
  const rolledBack = await incrementalImport('session', filePath, deps)
  assert.equal(rolledBack.success, false)
  assert.equal(rolledBack.newMessageCount, 0)
  assert.equal(rolledBack.failure, undefined)
  assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM member').get(), { n: 0 })
  db.exec(
    `DROP TRIGGER abort_insert; CREATE TRIGGER abort_timestamp BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT, 'timestamp failed'); END;`
  )
  const committed = await incrementalImport('session', filePath, deps, { metaUpdateMode: 'none' })
  assert.equal(committed.success, false)
  assert.equal(committed.newMessageCount, 1)
  assert.equal(committed.batch?.writtenCount, 1)
  assert.equal(committed.updates?.membersAdded, 1)
  assert.equal(committed.failure?.state, 'committed')
  assert.equal(committed.failure?.stage, 'finalize')
  assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM message').get(), { n: 1 })
})

test('append preview excludes invalid rows without reserving their IDs or changing the session', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dbPath = path.join(root, 'session.db')
  const filePath = path.join(root, 'preview.jsonl')
  seedSessionDb(dbPath)
  const message = {
    _type: 'message',
    sender: 'alice',
    platformMessageId: 'one',
    timestamp: 100,
    type: 0,
    content: 'hi',
  }
  const rows = [
    { _type: 'header', chatlab: { version: '0.0.2' }, meta: { name: 'Updated', platform: 'wechat', type: 'private' } },
    { _type: 'member', platformId: 'alice', accountName: 'Alice' },
    { ...message, sender: '', platformMessageId: 'invalid' },
    { ...message, timestamp: null },
    { ...message, timestamp: 'invalid' },
    message,
    message,
  ]
  fs.writeFileSync(filePath, rows.map((row) => JSON.stringify(row)).join('\n'))
  const deps = createDeps(dbPath)
  const preview = await analyzeIncrementalImport('session', filePath, deps)
  assert.equal(preview.totalInFile, 5)
  assert.equal(preview.newMessageCount, 1)
  assert.equal(preview.duplicateCount, 1)
  const db = deps.openDatabase('session', true)
  try {
    assert.deepEqual(
      db
        .prepare(
          'SELECT name, (SELECT COUNT(*) FROM member) AS members, (SELECT COUNT(*) FROM message) AS messages FROM meta'
        )
        .get(),
      { name: 'Existing Session', members: 0, messages: 0 }
    )
  } finally {
    db.close()
  }

  const written = await incrementalImport('session', filePath, deps)
  assert.equal(written.newMessageCount, preview.newMessageCount)
  assert.equal(written.batch?.duplicateCount, preview.duplicateCount)
  assert.deepEqual(written.batch?.errorReasonCounts, { MISSING_SENDER: 1, MISSING_TIMESTAMP: 1, INVALID_TIMESTAMP: 1 })
  assert.equal(written.batch?.errorCount, preview.totalInFile - preview.newMessageCount - preview.duplicateCount)
})

test('confirming an append reads messages written by another import after the preview', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dbPath = path.join(root, 'session.db')
  const filePath = path.join(root, 'incoming.json')
  seedSessionDb(dbPath)
  const deps = createDeps(dbPath)
  const first = { platformMessageId: 'first' }
  writeDedupFixture(filePath, [first, { platformMessageId: 'second' }])
  const preview = await analyzeIncrementalImport('session', filePath, deps)
  assert.equal(preview.newMessageCount, 2)
  seedExistingMessage(dbPath, first)

  const written = await incrementalImport('session', filePath, deps)
  assert.equal(written.newMessageCount, 1)
  assert.equal(written.batch?.duplicateCount, 1)
  assert.equal(written.session?.totalCount, 2)
})

test('continues incremental session indexing with the stored gap threshold', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'incremental-threshold.json')
  seedSessionDb(dbPath)

  const seededDb = openBetterSqliteDatabase(dbPath, { nativeBinding })
  seededDb.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run('wxid_alice', 'Alice')
  const member = seededDb.prepare('SELECT id FROM member WHERE platform_id = ?').get('wxid_alice') as { id: number }
  seededDb
    .prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, ?, ?)')
    .run(member.id, 100, 0, 'before')
  generateSessionIndex(seededDb, 60)
  seededDb.close()

  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 200 },
      meta: { name: 'Threshold', platform: 'wechat', type: 'private' },
      members: [{ platformId: 'wxid_alice', accountName: 'Alice' }],
      messages: [
        {
          sender: 'wxid_alice',
          accountName: 'Alice',
          timestamp: 200,
          type: 0,
          content: 'after',
        },
      ],
    }),
    'utf8'
  )

  const result = await incrementalImport('session', filePath, createDeps(dbPath))
  assert.equal(result.success, true)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const counts = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM segment) AS segments,
         (SELECT session_gap_threshold FROM meta LIMIT 1) AS gapThreshold`
    )
    .get() as { segments: number; gapThreshold: number | null }
  db.close()

  assert.deepEqual(counts, { segments: 2, gapThreshold: 60 })
})

test('preserves ChatLab JSON member aliases during incremental import', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'chatlab.json')
  seedSessionDb(dbPath)
  writeChatLabJson(filePath)

  const result = await incrementalImport('session', filePath, createDeps(dbPath))
  assert.equal(result.success, true)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const row = db.prepare("SELECT aliases FROM member WHERE platform_id = 'wxid_alice'").get() as
    | { aliases: string }
    | undefined
  db.close()

  assert.deepEqual(JSON.parse(row?.aliases ?? '[]'), ['Ally'])
})

test('canonicalizes reserved SYSTEM senders during incremental ChatLab imports', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'system-events.jsonl')
  seedSessionDb(dbPath)
  writeSystemChatLabJsonl(filePath)

  const result = await incrementalImport('session', filePath, createDeps(dbPath))

  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 2)
  assert.equal(result.session?.memberCount, 1)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const member = db.prepare('SELECT account_name, group_nickname FROM member WHERE platform_id = ?').get('SYSTEM') as
    | { account_name: string | null; group_nickname: string | null }
    | undefined
  const message = db
    .prepare(
      `SELECT msg.sender_account_name, msg.sender_group_nickname
       FROM message msg
       JOIN member m ON m.id = msg.sender_id
       WHERE m.platform_id = ?`
    )
    .get('SYSTEM') as { sender_account_name: string | null; sender_group_nickname: string | null } | undefined
  db.close()

  assert.deepEqual(member, { account_name: '系统消息', group_nickname: '系统消息' })
  assert.deepEqual(message, { sender_account_name: '系统消息', sender_group_nickname: '系统消息' })
})

test('does not deduplicate messages that only share timestamp, sender and content', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'different-type.json')
  seedSessionDb(dbPath)

  const db = openBetterSqliteDatabase(dbPath, { nativeBinding })
  db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run('wxid_alice', 'Alice')
  const member = db.prepare('SELECT id FROM member WHERE platform_id = ?').get('wxid_alice') as { id: number }
  db.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, ?, ?)').run(
    member.id,
    1780330832,
    0,
    'same content'
  )
  db.close()

  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'Different Type', platform: 'wechat', type: 'private' },
      members: [{ platformId: 'wxid_alice', accountName: 'Alice' }],
      messages: [
        {
          sender: 'wxid_alice',
          accountName: 'Alice',
          timestamp: 1780330832,
          type: 1,
          content: 'same content',
        },
      ],
    }),
    'utf8'
  )

  const result = await incrementalImport('session', filePath, createDeps(dbPath))

  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 1)
  assert.equal(result.batch?.duplicateCount, 0)
})

test('deduplicates an ID-bearing copy of an existing fallback-only message', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'mixed-id.json')
  seedSessionDb(dbPath)

  const db = openBetterSqliteDatabase(dbPath, { nativeBinding })
  db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run('wxid_alice', 'Alice')
  const member = db.prepare('SELECT id FROM member WHERE platform_id = ?').get('wxid_alice') as { id: number }
  db.prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, ?, ?)').run(
    member.id,
    1780330832,
    0,
    'same message'
  )
  db.close()

  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'Mixed ID', platform: 'wechat', type: 'private' },
      members: [{ platformId: 'wxid_alice', accountName: 'Alice' }],
      messages: [
        {
          sender: 'wxid_alice',
          accountName: 'Alice',
          timestamp: 1780330832,
          type: 0,
          content: 'same message',
          platformMessageId: 'msg-1',
        },
      ],
    }),
    'utf8'
  )

  const deps = createDeps(dbPath)
  assert.deepEqual(await analyzeIncrementalImport('session', filePath, deps), {
    newMessageCount: 0,
    duplicateCount: 1,
    totalInFile: 1,
    platform: 'wechat',
  })

  const result = await incrementalImport('session', filePath, deps)
  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 0)
  assert.equal(result.batch?.duplicateCount, 1)

  const readonlyDb = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const row = readonlyDb.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }
  readonlyDb.close()
  assert.equal(row.count, 1)
})

test('preserves canonical dedup semantics while checking existing database candidates', async (t) => {
  const scenarios: Array<{
    name: string
    existing: DedupFixtureMessage
    incoming: DedupFixtureMessage[]
    expectedNew: number
    expectedDuplicates: number
    expectedPlatformIds: Array<string | null>
  }> = [
    {
      name: 'same platform ID wins even when content changed',
      existing: { platformMessageId: 'msg-1', content: 'original' },
      incoming: [{ platformMessageId: 'msg-1', content: 'edited' }],
      expectedNew: 0,
      expectedDuplicates: 1,
      expectedPlatformIds: ['msg-1'],
    },
    {
      name: 'fallback-only input matches an existing ID-bearing message',
      existing: { platformMessageId: 'msg-1' },
      incoming: [{}],
      expectedNew: 0,
      expectedDuplicates: 1,
      expectedPlatformIds: ['msg-1'],
    },
    {
      name: 'different stable IDs survive an identical fallback fingerprint',
      existing: { platformMessageId: 'msg-1' },
      incoming: [{ platformMessageId: 'msg-2' }],
      expectedNew: 1,
      expectedDuplicates: 0,
      expectedPlatformIds: ['msg-1', 'msg-2'],
    },
    {
      name: 'one fallback-only row bridges only one stable ID',
      existing: {},
      incoming: [{ platformMessageId: 'msg-1' }, { platformMessageId: 'msg-2' }],
      expectedNew: 1,
      expectedDuplicates: 1,
      expectedPlatformIds: [null, 'msg-2'],
    },
    {
      name: 'a bridged stable ID remains duplicate when repeated',
      existing: {},
      incoming: [{ platformMessageId: 'msg-1' }, { platformMessageId: 'msg-1' }, { platformMessageId: 'msg-2' }],
      expectedNew: 1,
      expectedDuplicates: 2,
      expectedPlatformIds: [null, 'msg-2'],
    },
    {
      name: 'an empty stored platform ID behaves as fallback-only',
      existing: { platformMessageId: '' },
      incoming: [{ platformMessageId: 'msg-1' }],
      expectedNew: 0,
      expectedDuplicates: 1,
      expectedPlatformIds: [''],
    },
    {
      name: 'empty and null content share the canonical fallback fingerprint',
      existing: { content: null },
      incoming: [{ content: '' }],
      expectedNew: 0,
      expectedDuplicates: 1,
      expectedPlatformIds: [null],
    },
    {
      name: 'reply target remains part of the fallback fingerprint',
      existing: { replyToMessageId: 'reply-1' },
      incoming: [{ replyToMessageId: 'reply-2' }],
      expectedNew: 1,
      expectedDuplicates: 0,
      expectedPlatformIds: [null, null],
    },
  ]

  for (const scenario of scenarios) {
    await t.test(scenario.name, async (st) => {
      const tempDir = makeTempDir()
      st.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

      const dbPath = path.join(tempDir, 'session.db')
      const filePath = path.join(tempDir, 'incoming.json')
      seedSessionDb(dbPath)
      seedExistingMessage(dbPath, scenario.existing)
      writeDedupFixture(filePath, scenario.incoming)

      const deps = createDeps(dbPath)
      const analysis = await analyzeIncrementalImport('session', filePath, deps)
      assert.equal(analysis.newMessageCount, scenario.expectedNew)
      assert.equal(analysis.duplicateCount, scenario.expectedDuplicates)

      const result = await incrementalImport('session', filePath, deps)
      assert.equal(result.success, true)
      assert.equal(result.newMessageCount, scenario.expectedNew)
      assert.equal(result.batch?.duplicateCount, scenario.expectedDuplicates)

      const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
      const rows = db.prepare('SELECT platform_message_id FROM message ORDER BY id').all() as Array<{
        platform_message_id: string | null
      }>
      db.close()
      assert.deepEqual(
        rows.map((row) => row.platform_message_id),
        scenario.expectedPlatformIds
      )
    })
  }
})

test('bridges stable IDs to repeated fallback-only occurrences one for one', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'incoming.json')
  seedSessionDb(dbPath)
  seedExistingMessage(dbPath, {})

  const seededDb = openBetterSqliteDatabase(dbPath, { nativeBinding })
  const member = seededDb.prepare('SELECT id FROM member WHERE platform_id = ?').get('wxid_alice') as { id: number }
  seededDb
    .prepare('INSERT INTO message (sender_id, ts, type, content) VALUES (?, ?, ?, ?)')
    .run(member.id, 1780330832, 0, 'same message')
  seededDb.close()

  fs.writeFileSync(
    filePath,
    JSON.stringify({
      weflow: { version: '1.0.0' },
      session: { wxid: 'wxid_alice', displayName: 'Alice', type: '私聊' },
      messages: ['msg-1', 'msg-2', 'msg-3'].map((platformMessageId, index) => ({
        localId: index + 1,
        platformMessageId,
        createTime: 1780330832,
        type: '文本消息',
        content: 'same message',
        senderUsername: 'wxid_alice',
        senderDisplayName: 'Alice',
      })),
    })
  )

  const deps = createDeps(dbPath)
  const analysis = await analyzeIncrementalImport('session', filePath, deps, { formatId: 'weflow' })
  assert.equal(analysis.newMessageCount, 1)
  assert.equal(analysis.duplicateCount, 2)

  const result = await incrementalImport('session', filePath, deps, { formatId: 'weflow' })
  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 1)
  assert.equal(result.batch?.duplicateCount, 2)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const rows = db.prepare('SELECT platform_message_id FROM message ORDER BY id').all() as Array<{
    platform_message_id: string | null
  }>
  db.close()
  assert.deepEqual(
    rows.map((row) => row.platform_message_id),
    [null, null, 'msg-3']
  )
})

test('deduplicates an append from a different exporting account by content fingerprint', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'bob-export.json')
  // Alice owns the session; Bob's export of the same chat carries his own message IDs
  // plus one message Alice's copy never saw.
  seedOwnedSession(
    dbPath,
    'wxid_alice',
    CROSS_SOURCE_SHARED.map((message, index) => ({ ...message, id: `alice-${index + 1}` }))
  )
  writeWeFlowExport(filePath, [
    ...CROSS_SOURCE_SHARED.map((message, index) => ({ ...message, id: `bob-${index + 1}` })),
    { id: 'bob-4', ts: 1780330835, sender: 'wxid_bob', content: 'bye', isSend: 1 },
  ])

  const deps = createDeps(dbPath)
  assert.deepEqual(await analyzeIncrementalImport('session', filePath, deps, { formatId: 'weflow' }), {
    newMessageCount: 1,
    duplicateCount: 3,
    totalInFile: 4,
    platform: 'weixin',
  })

  const result = await incrementalImport('session', filePath, deps, { formatId: 'weflow' })
  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 1)
  assert.equal(result.batch?.duplicateCount, 3)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const rows = db.prepare('SELECT content FROM message ORDER BY ts, id').all() as Array<{ content: string }>
  const meta = db.prepare('SELECT owner_id, name FROM meta LIMIT 1').get()
  db.close()

  assert.deepEqual(
    rows.map((row) => row.content),
    ['hello', 'hi', 'how are you', 'bye']
  )
  assert.deepEqual(meta, { owner_id: 'wxid_alice', name: 'Bob (local)' })
})

test('matches cross-source replies by the retained target, including replies to replies', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))
  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'chat.jsonl')
  seedOwnedSession(dbPath, 'wxid_alice', [])
  const deps = createDeps(dbPath)
  const parent = { _type: 'message', sender: 'wxid_alice', timestamp: 1780330832, type: 0, content: 'hello' }
  const reply = { ...parent, sender: 'wxid_bob', timestamp: parent.timestamp + 1, type: 25, content: 'yes' }
  const followUp = { ...reply, sender: parent.sender, timestamp: reply.timestamp + 1, content: 'thanks' }
  const writeExport = (owner: string, messages: DedupFixtureMessage[]) => {
    const header = {
      _type: 'header',
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'Chat', platform: 'wechat', type: 'private', ownerId: owner },
    }
    fs.writeFileSync(filePath, [header, ...messages].map((line) => JSON.stringify(line)).join('\n') + '\n')
  }
  writeExport('wxid_alice', [
    { ...parent, platformMessageId: 'a1' },
    { ...reply, platformMessageId: 'a2', replyToMessageId: 'a1' },
    { ...followUp, platformMessageId: 'a3', replyToMessageId: 'a2' },
  ])
  assert.equal((await incrementalImport('session', filePath, deps)).newMessageCount, 3)

  const shared = [
    { ...followUp, platformMessageId: 'b3', replyToMessageId: 'b2' },
    { ...reply, platformMessageId: 'b2', replyToMessageId: 'b1' },
    { ...parent, platformMessageId: 'b1' },
  ]
  writeExport('wxid_bob', shared)
  assert.equal((await analyzeIncrementalImport('session', filePath, deps)).newMessageCount, 0)
  writeExport('wxid_bob', [
    ...shared,
    { ...reply, platformMessageId: 'b4', replyToMessageId: 'b1' },
    { ...followUp, platformMessageId: 'b5', replyToMessageId: 'b4' },
  ])
  assert.equal((await analyzeIncrementalImport('session', filePath, deps)).newMessageCount, 2)
  const result = await incrementalImport('session', filePath, deps)
  assert.equal(result.newMessageCount, 2)
  assert.equal(result.batch?.duplicateCount, 3)
  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const rows = db
    .prepare('SELECT platform_message_id AS id, reply_to_message_id AS target FROM message ORDER BY id')
    .all()
  db.close()
  assert.deepEqual(rows, [
    { id: 'a1', target: null },
    { id: 'a2', target: 'a1' },
    { id: 'a3', target: 'a2' },
    { id: 'b4', target: 'a1' },
    { id: 'b5', target: 'b4' },
  ])
  assert.equal((await incrementalImport('session', filePath, deps)).newMessageCount, 0)
})

test('resolves quotes to the retained parent after a cross-source append', async (t) => {
  const original = { ts: 1780330832, sender: 'wxid_alice', content: 'hello', isSend: 1 as const }
  const parent = {
    _type: 'message',
    sender: original.sender,
    timestamp: original.ts,
    type: 0,
    content: original.content,
    platformMessageId: 'bob-1',
  }
  const exact = { ...parent, platformMessageId: 'alice-1' }
  const reply = {
    ...parent,
    sender: 'wxid_bob',
    timestamp: original.ts + 5000,
    type: 25,
    content: 'reply',
    platformMessageId: 'bob-2',
    replyToMessageId: 'bob-1',
  }
  const filler = Array.from({ length: 4999 }, (_, i) => ({
    ...parent,
    timestamp: original.ts + 1 + i,
    content: `other-${i}`,
    platformMessageId: `other-${i}`,
  }))
  const cases = [
    {
      name: 'parent in the previous parser batch',
      stored: ['alice-1'],
      messages: [parent, ...filler, reply],
      target: 'alice-1',
      added: 5000,
    },
    { name: 'reply before its parent', stored: ['alice-1'], messages: [reply, parent], target: 'alice-1', added: 1 },
    {
      name: 'reply without its own ID stays deduplicated on reimport',
      stored: ['alice-1'],
      messages: [{ ...reply, platformMessageId: undefined }, parent],
      target: 'alice-1',
      added: 1,
    },
    {
      name: 'late exact ID takes one of two identical rows',
      stored: ['alice-1', 'alice-2'],
      messages: [parent, reply, exact],
      target: 'alice-2',
      added: 1,
    },
    {
      name: 'late exact ID displaces the parent',
      stored: ['alice-1'],
      messages: [parent, reply, exact],
      target: 'bob-1',
      added: 2,
    },
  ]

  for (const { name, stored, messages, target, added } of cases) {
    await t.test(name, async (t) => {
      const tempDir = makeTempDir()
      t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))
      const dbPath = path.join(tempDir, 'session.db')
      const filePath = path.join(tempDir, 'bob.jsonl')
      seedOwnedSession(
        dbPath,
        'wxid_alice',
        stored.map((id) => ({ ...original, id }))
      )
      // An older, unresolved reference with the same ID belongs to the original export.
      const existing = openBetterSqliteDatabase(dbPath, { nativeBinding })
      existing
        .prepare(
          `INSERT INTO message (sender_id, ts, type, content, reply_to_message_id)
        SELECT id, ?, ?, 'old reply', ? FROM member WHERE platform_id = ?`
        )
        .run(original.ts - 1, reply.type, reply.replyToMessageId, original.sender)
      existing.close()
      const header = {
        _type: 'header',
        chatlab: { version: '0.0.2', exportedAt: 1780330900 },
        meta: { name: 'Alice', platform: 'wechat', type: 'private', ownerId: 'wxid_bob' },
      }
      fs.writeFileSync(filePath, [header, ...messages].map((line) => JSON.stringify(line)).join('\n') + '\n')

      const deps = createDeps(dbPath)
      const analysis = await analyzeIncrementalImport('session', filePath, deps)
      assert.equal(analysis.newMessageCount, added)
      assert.equal(analysis.duplicateCount, messages.length - added)
      const result = await incrementalImport('session', filePath, deps)
      assert.equal(result.success, true)
      assert.equal(result.newMessageCount, added)
      assert.equal(result.batch?.duplicateCount, messages.length - added)

      const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
      const [previous, quote] = db.prepare(`${FULL_MSG_SELECT} WHERE msg.type = ? ORDER BY msg.id`).all(reply.type)
      db.close()
      assert.equal(previous?.replyToMessageId, reply.replyToMessageId)
      assert.equal(quote?.replyToMessageId, target)
      assert.equal(quote?.replyToContent, original.content)
      assert.equal(quote?.replyToSenderName, original.sender)
      assert.equal((await analyzeIncrementalImport('session', filePath, deps)).newMessageCount, 0)
      const repeated = await incrementalImport('session', filePath, deps)
      assert.equal(repeated.success, true)
      assert.equal(repeated.newMessageCount, 0)
      assert.equal(repeated.batch?.duplicateCount, messages.length)
    })
  }
})

test('keeps trusting stable IDs when the exporting account owns the session', async (t) => {
  // Same-namespace IDs stay authoritative: message-deduplicator.ts only bridges ID-bearing copies
  // to fallback-only ones, since "Comparing this key against other ID-bearing messages would
  // incorrectly merge distinct platform messages". This test pins that existing rule, not a bug.
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'alice-reexport.json')
  // Alice owns both sides, so an unseen ID still proves the message is new.
  seedOwnedSession(
    dbPath,
    'wxid_alice',
    CROSS_SOURCE_SHARED.map((message, index) => ({ ...message, id: `alice-${index + 1}` }))
  )
  writeWeFlowExport(
    filePath,
    // Alice's own export marks her messages as sent, which makes her the inferred owner.
    CROSS_SOURCE_SHARED.map((message, index) => ({
      ...message,
      id: `alice-export-${index + 1}`,
      isSend: (message.sender === 'wxid_alice' ? 1 : 0) as 0 | 1,
    }))
  )

  const deps = createDeps(dbPath)
  const result = await incrementalImport('session', filePath, deps, { formatId: 'weflow' })

  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 3)
  assert.equal(result.batch?.duplicateCount, 0)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const count = db.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }
  db.close()
  assert.equal(count.count, 6)
})

test('keeps one occurrence per incoming copy when a cross-source file repeats a fingerprint', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'bob-repeat-export.json')
  // Alice's session holds Bob's message once, with the ID her export gave it. Bob's own export
  // numbers that same message twice in his own namespace, so both copies carry fingerprint F.
  seedOwnedSession(dbPath, 'wxid_alice', [
    { id: 'alice-1', ts: 1780330832, sender: 'wxid_bob', content: 'hello', isSend: 0 },
  ])
  writeWeFlowExport(filePath, [
    { id: 'bob-1', ts: 1780330832, sender: 'wxid_bob', content: 'hello', isSend: 1 },
    { id: 'bob-2', ts: 1780330832, sender: 'wxid_bob', content: 'hello', isSend: 1 },
  ])

  const deps = createDeps(dbPath)
  const result = await incrementalImport('session', filePath, deps, { formatId: 'weflow' })

  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 1)
  assert.equal(result.batch?.duplicateCount, 1)

  const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM message msg
       JOIN member m ON msg.sender_id = m.id
       WHERE m.platform_id = ? AND msg.ts = ? AND msg.content = ?`
    )
    .get('wxid_bob', 1780330832, 'hello') as { count: number }
  db.close()
  // The existing occurrence absorbs one copy; the second one must still be stored.
  assert.equal(row.count, 2)
})

test('keeps a repeated message when a later cross-source append also contains its imported copy', async (t) => {
  const repeated = { ts: 1780330835, sender: 'wxid_bob', content: 'bye', isSend: 1 as const }
  const imported = { ...repeated, id: 'bob-1' }
  const edited = { ...imported, content: 'edited' }
  const unseen = { ...repeated, id: 'bob-2' }
  // One full parser batch, so the two copies are not resolved together.
  const filler = Array.from({ length: 5000 }, (_, index) => ({
    id: 'bob-filler-' + index,
    ts: 1780340000 + index,
    sender: 'wxid_bob',
    content: 'filler',
    isSend: 1 as const,
  }))
  const cases = [
    { name: 'imported copy first', messages: [imported, unseen], newMessageCount: 1 },
    { name: 'imported copy last', messages: [unseen, imported], newMessageCount: 1 },
    { name: 'imported copy in a later batch', messages: [unseen, ...filler, imported], newMessageCount: 5001 },
    { name: 'edited copy first', messages: [edited, unseen], newMessageCount: 1 },
    { name: 'edited copy last', messages: [unseen, edited], newMessageCount: 1 },
    { name: 'edited copy in an earlier batch', messages: [edited, ...filler, unseen], newMessageCount: 5001 },
    { name: 'edited copy in a later batch', messages: [unseen, ...filler, edited], newMessageCount: 5001 },
  ]

  for (const { name, messages, newMessageCount } of cases) {
    await t.test(name, async (t) => {
      const tempDir = makeTempDir()
      t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

      const dbPath = path.join(tempDir, 'session.db')
      const firstPath = path.join(tempDir, 'bob-first.json')
      const secondPath = path.join(tempDir, 'bob-second.json')
      seedOwnedSession(
        dbPath,
        'wxid_alice',
        CROSS_SOURCE_SHARED.map((message, index) => ({ ...message, id: 'alice-' + index }))
      )
      writeWeFlowExport(firstPath, [imported])
      writeWeFlowExport(secondPath, messages)

      const deps = createDeps(dbPath)
      const first = await incrementalImport('session', firstPath, deps, { formatId: 'weflow' })
      assert.equal(first.newMessageCount, 1)

      const analysis = await analyzeIncrementalImport('session', secondPath, deps, { formatId: 'weflow' })
      assert.equal(analysis.newMessageCount, newMessageCount)
      assert.equal(analysis.duplicateCount, 1)

      const second = await incrementalImport('session', secondPath, deps, { formatId: 'weflow' })
      assert.equal(second.success, true)
      assert.equal(second.newMessageCount, newMessageCount)
      assert.equal(second.batch?.duplicateCount, 1)

      const db = openBetterSqliteDatabase(dbPath, { readonly: true, nativeBinding })
      const rows = db
        .prepare('SELECT platform_message_id AS id FROM message WHERE content = ? ORDER BY platform_message_id')
        .all('bye') as Array<{ id: string }>
      db.close()
      // Each copy is stored once under its own ID, so importing the same file again adds nothing.
      assert.deepEqual(
        rows.map((row) => row.id),
        ['bob-1', 'bob-2']
      )
      const repeat = await analyzeIncrementalImport('session', secondPath, deps, { formatId: 'weflow' })
      assert.equal(repeat.newMessageCount, 0)
    })
  }
})

test('deduplicates repeated input across parser message batches', async (t) => {
  const tempDir = makeTempDir()
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

  const dbPath = path.join(tempDir, 'session.db')
  const filePath = path.join(tempDir, 'cross-batch.jsonl')
  seedSessionDb(dbPath)

  const lines: unknown[] = [
    {
      _type: 'header',
      chatlab: { version: '0.0.2', exportedAt: 1780330900 },
      meta: { name: 'Cross Batch', platform: 'wechat', type: 'private' },
    },
    { _type: 'member', platformId: 'wxid_alice', accountName: 'Alice' },
  ]
  for (let index = 0; index < 5000; index++) {
    lines.push({
      _type: 'message',
      sender: 'wxid_alice',
      timestamp: 1780330832 + index,
      type: 0,
      content: `message-${index}`,
      platformMessageId: `msg-${index}`,
    })
  }
  lines.push({
    _type: 'message',
    sender: 'wxid_alice',
    timestamp: 1780330832,
    type: 0,
    content: 'message-0',
    platformMessageId: 'msg-0',
  })
  fs.writeFileSync(filePath, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf8')

  const deps = createDeps(dbPath)
  const analysis = await analyzeIncrementalImport('session', filePath, deps)
  assert.equal(analysis.newMessageCount, 5000)
  assert.equal(analysis.duplicateCount, 1)

  const result = await incrementalImport('session', filePath, deps)
  assert.equal(result.success, true)
  assert.equal(result.newMessageCount, 5000)
  assert.equal(result.batch?.duplicateCount, 1)
})
