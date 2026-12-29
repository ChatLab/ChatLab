import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import type { DatabaseAdapter } from '@openchatlab/core'
import { CHAT_DB_TABLES } from '@openchatlab/core'
import { deduplicationJsonl, readMessages, retainedMessages } from '../../../../tests/fixtures/import-dedup.mts'
import { SqliteWasmDatabaseAdapter } from '../sqlite/adapter'
import type { WorkspaceDatabaseStage } from '../storage/workspace-database'
import type { BrowserParseSource } from './chatlab-parser'
import { BrowserSessionCatalog } from './session-catalog'
import { BrowserSessionRuntime, sessionDatabaseFilename, type WorkspaceDatabasePort } from './session-runtime'

class MemoryWorkspaceDatabase implements WorkspaceDatabasePort {
  private readonly databases = new Map<string, { raw: Database; adapter: SqliteWasmDatabaseAdapter }>()
  readonly deleted: string[] = []
  failOnFilename: string | undefined
  requireWorkspaceLease = false
  workspaceLeaseDepth = 0
  workspaceLeaseEntries = 0
  workspaceLeaseSignal: AbortSignal | undefined

  constructor(private readonly sqlite3: Sqlite3Static) {}

  async withWorkspaceLease<T>(
    operation: () => Promise<T>,
    _onStage?: (stage: WorkspaceDatabaseStage) => void,
    signal?: AbortSignal
  ): Promise<T> {
    const isOutermost = this.workspaceLeaseDepth === 0
    if (isOutermost) this.workspaceLeaseEntries += 1
    this.workspaceLeaseSignal = signal
    this.workspaceLeaseDepth += 1
    try {
      return await operation()
    } finally {
      this.workspaceLeaseDepth -= 1
    }
  }

  async withDatabase<T>(
    filename: string,
    schemaSql: string,
    operation: (db: DatabaseAdapter) => T | Promise<T>
  ): Promise<T> {
    this.assertWorkspaceLease()
    let entry = this.databases.get(filename)
    if (!entry) {
      const raw = new this.sqlite3.oo1.DB(':memory:', 'c')
      entry = { raw, adapter: new SqliteWasmDatabaseAdapter(this.sqlite3, raw) }
      this.databases.set(filename, entry)
    }
    entry.adapter.exec(schemaSql)
    if (this.failOnFilename === filename) throw new Error('simulated database write failure')
    return operation(entry.adapter)
  }

  async deleteDatabase(filename: string): Promise<boolean> {
    this.assertWorkspaceLease()
    const entry = this.databases.get(filename)
    if (!entry) return false
    entry.adapter.close()
    this.databases.delete(filename)
    this.deleted.push(filename)
    return true
  }

  async ensureCapacity(_minimum: number): Promise<number> {
    this.assertWorkspaceLease()
    return 32
  }

  async getDatabaseFilenames(): Promise<string[]> {
    this.assertWorkspaceLease()
    return [...this.databases.keys()]
  }

  getDatabase(filename: string): DatabaseAdapter | undefined {
    return this.databases.get(filename)?.adapter
  }

  dispose(): void {
    for (const entry of this.databases.values()) entry.adapter.close()
    this.databases.clear()
  }

  private assertWorkspaceLease(): void {
    if (this.requireWorkspaceLease && this.workspaceLeaseDepth === 0) {
      throw new Error('workspace database operation ran without a lease')
    }
  }
}

function source(name: string, value: unknown): BrowserParseSource {
  const content = typeof value === 'string' ? value : JSON.stringify(value)
  const blob = new Blob([content])
  return {
    name,
    size: blob.size,
    type: 'application/json',
    text: () => blob.text(),
    arrayBuffer: () => blob.arrayBuffer(),
    slice: (start, end) => blob.slice(start, end),
  }
}

function chat(name: string, sender: string, timestamp: number) {
  return {
    chatlab: { version: '1', exportedAt: timestamp },
    meta: { name, platform: 'wechat', type: 'group', ownerId: sender },
    messages: [{ sender, accountName: sender, timestamp, type: 0, content: `message-${timestamp}` }],
  }
}

function chatJsonl(name: string, sender: string, timestamp: number): string {
  return [
    JSON.stringify({
      _type: 'header',
      chatlab: { version: '1', exportedAt: timestamp },
      meta: { name, platform: 'wechat', type: 'group', ownerId: sender },
    }),
    JSON.stringify({ _type: 'member', platformId: sender, accountName: sender }),
    JSON.stringify({
      _type: 'message',
      sender,
      accountName: sender,
      timestamp,
      type: 0,
      content: `message-${timestamp}`,
    }),
  ].join('\n')
}

function chatWithSystemMessage() {
  return {
    chatlab: { version: '0.0.2', exportedAt: 1 },
    meta: { name: 'System Test', platform: 'custom', type: 'group', ownerId: 'alice' },
    members: [{ platformId: 'alice', accountName: 'Alice' }],
    messages: [
      { sender: 'alice', accountName: 'Alice', timestamp: 1, type: 0, content: 'hello' },
      {
        sender: 'SYSTEM',
        accountName: 'System',
        timestamp: 2,
        type: 80,
        content: 'Bob joined the group',
      },
    ],
  }
}

describe('BrowserSessionRuntime', () => {
  it('parses imports before acquiring the workspace lease and keeps persistence inside it', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    database.requireWorkspaceLease = true
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'lease-scope-session',
      now: () => 100,
    })
    const baseSource = source('lease-scope.jsonl', chatJsonl('Lease Scope', 'alice', 1))
    const abortController = new AbortController()
    let parsedWithoutLease = false
    const fixture: BrowserParseSource = {
      ...baseSource,
      async text() {
        assert.equal(database.workspaceLeaseDepth, 0)
        parsedWithoutLease = true
        return baseSource.text()
      },
    }

    try {
      const result = await runtime.importSource(fixture, {
        formatId: 'chatlab-jsonl',
        signal: abortController.signal,
      })

      assert.equal(result.sessionId, 'lease-scope-session')
      assert.equal(parsedWithoutLease, true)
      assert.equal(database.workspaceLeaseEntries, 1)
      assert.equal(database.workspaceLeaseDepth, 0)
      assert.equal(database.workspaceLeaseSignal, abortController.signal)
    } finally {
      database.dispose()
    }
  })

  it('imports isolated sessions, persists catalog data, renames one, and deletes only its database', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const ids = ['session-one', 'session-two']
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => ids.shift() ?? 'unexpected',
      now: () => 100,
    })

    const first = await runtime.importSource(source('one.json', chat('One', 'alice', 1)), { formatId: 'chatlab' })
    const second = await runtime.importSource(source('two.jsonl', chatJsonl('Two', 'bob', 2)), {
      formatId: 'chatlab-jsonl',
    })

    assert.deepEqual(first, {
      sessionId: 'session-one',
      formatId: 'chatlab',
      messageCount: 1,
      memberCount: 1,
      skippedCount: 0,
    })
    assert.equal(second.sessionId, 'session-two')
    assert.equal(second.formatId, 'chatlab-jsonl')
    assert.deepEqual(
      (await runtime.listSessions()).map((item) => ({ id: item.id, name: item.name, messageCount: item.messageCount })),
      [
        { id: 'session-two', name: 'Two', messageCount: 1 },
        { id: 'session-one', name: 'One', messageCount: 1 },
      ]
    )

    assert.equal(await runtime.renameSession('session-one', 'Renamed'), true)
    assert.equal((await runtime.getSession('session-one'))?.name, 'Renamed')
    assert.equal(await runtime.deleteSession('session-one'), true)
    assert.equal(await runtime.getSession('session-one'), null)
    assert.ok(database.getDatabase(sessionDatabaseFilename('session-two')))
    assert.equal(database.getDatabase(sessionDatabaseFilename('session-one')), undefined)
    assert.deepEqual(database.deleted, [sessionDatabaseFilename('session-one')])

    const secondDb = database.getDatabase(sessionDatabaseFilename('session-two'))
    assert.deepEqual(secondDb?.prepare('SELECT content FROM message').get(), { content: 'message-2' })
    database.dispose()
  })

  it('builds the imported session index with the requested gap threshold', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'threshold-session',
      now: () => 100,
    })

    try {
      await runtime.importSource(source('threshold.json', chat('Threshold', 'alice', 1)), {
        formatId: 'chatlab',
        sessionGapThreshold: 60,
      })

      const db = database.getDatabase(sessionDatabaseFilename('threshold-session'))
      assert.ok(db)
      const meta = db.prepare('SELECT session_gap_threshold FROM meta LIMIT 1').get() as {
        session_gap_threshold: number | null
      }
      assert.equal(meta.session_gap_threshold, 60)
      assert.equal((db.prepare('SELECT COUNT(*) AS count FROM segment').get() as { count: number }).count, 1)
    } finally {
      database.dispose()
    }
  })

  it('excludes JSONL replays from messages, inferred members and the last activity time', async (t) => {
    const database = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    t.after(() => database.dispose())
    const runtime = new BrowserSessionRuntime(database, { createSessionId: () => 'replay' })
    const result = await runtime.importSource(source('replay.jsonl', deduplicationJsonl()))
    assert.equal(result.messageCount, retainedMessages.length)
    assert.equal(result.skippedCount, 0)
    const session = await runtime.getSession(result.sessionId)
    assert.equal(session?.messageCount, retainedMessages.length)
    assert.equal(session?.memberCount, 2)
    assert.equal(session?.lastMessageTs, 102)
    const db = database.getDatabase(sessionDatabaseFilename(result.sessionId))
    assert.deepEqual(db?.prepare(readMessages).all(), retainedMessages)
    assert.deepEqual(db?.prepare('SELECT platform_id FROM member ORDER BY platform_id').all(), [
      { platform_id: 'alice' },
      { platform_id: 'silent' },
    ])
  })

  it('canonicalizes reserved SYSTEM senders and excludes them from catalog member counts', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'system-session',
      now: () => 100,
    })

    const result = await runtime.importSource(source('system.json', chatWithSystemMessage()), {
      formatId: 'chatlab',
    })

    assert.deepEqual(result, {
      sessionId: 'system-session',
      formatId: 'chatlab',
      messageCount: 2,
      memberCount: 1,
      skippedCount: 0,
    })
    assert.equal((await runtime.getSession('system-session'))?.memberCount, 1)

    const sessionDb = database.getDatabase(sessionDatabaseFilename('system-session'))
    assert.deepEqual(
      sessionDb?.prepare('SELECT account_name, group_nickname FROM member WHERE platform_id = ?').get('SYSTEM'),
      { account_name: '系统消息', group_nickname: '系统消息' }
    )
    assert.deepEqual(
      sessionDb
        ?.prepare(
          `SELECT msg.sender_account_name, msg.sender_group_nickname
           FROM message msg
           JOIN member m ON m.id = msg.sender_id
           WHERE m.platform_id = ?`
        )
        .get('SYSTEM'),
      { sender_account_name: '系统消息', sender_group_nickname: '系统消息' }
    )
    database.dispose()
  })

  it('preserves an ordinary WhatsApp participant named SYSTEM', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'whatsapp-system-participant',
      now: () => 100,
    })
    const fixture = source('WhatsApp-SYSTEM.txt', '2024/01/02 03:04 - SYSTEM: hello\n')

    const result = await runtime.importSource(fixture)

    assert.deepEqual(result, {
      sessionId: 'whatsapp-system-participant',
      formatId: 'whatsapp-native',
      messageCount: 1,
      memberCount: 1,
      skippedCount: 0,
    })
    assert.equal((await runtime.getSession('whatsapp-system-participant'))?.memberCount, 1)

    const sessionDb = database.getDatabase(sessionDatabaseFilename('whatsapp-system-participant'))
    assert.deepEqual(
      sessionDb?.prepare('SELECT account_name, group_nickname FROM member WHERE platform_id = ?').get('SYSTEM'),
      { account_name: 'SYSTEM', group_nickname: null }
    )
    assert.deepEqual(
      sessionDb
        ?.prepare(
          `SELECT msg.sender_account_name, msg.sender_group_nickname, msg.type
           FROM message msg
           JOIN member m ON m.id = msg.sender_id
           WHERE m.platform_id = ?`
        )
        .get('SYSTEM'),
      { sender_account_name: 'SYSTEM', sender_group_nickname: null, type: 0 }
    )
    database.dispose()
  })

  it('detects and imports a WhatsApp TXT source through the shared browser parser', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'whatsapp-session',
      now: () => 100,
    })
    const fixture = source(
      '与Alice的 WhatsApp 聊天.txt',
      [
        'Messages and calls are end-to-end encrypted.',
        '2024/01/02 03:04 - Alice: hello whatsapp',
        '2024/01/02 03:05 - Bob: second message',
        '2024/01/02 03:06 - Alice changed the group description',
        '',
      ].join('\n')
    )

    assert.equal(await runtime.detectFormat(fixture), 'whatsapp-native')
    assert.deepEqual(
      runtime.getSupportedFormats().find((format) => format.id === 'whatsapp-native'),
      {
        id: 'whatsapp-native',
        name: 'WhatsApp TXT',
        platform: 'whatsapp',
        extensions: ['.txt'],
      }
    )

    const result = await runtime.importSource(fixture)

    assert.deepEqual(result, {
      sessionId: 'whatsapp-session',
      formatId: 'whatsapp-native',
      messageCount: 3,
      memberCount: 3,
      skippedCount: 0,
    })
    assert.deepEqual(await runtime.listSessions(), [
      {
        id: 'whatsapp-session',
        name: 'Alice',
        platform: 'whatsapp',
        type: 'private',
        importedAt: 100,
        messageCount: 3,
        memberCount: 3,
        groupId: null,
        groupAvatar: null,
        ownerId: null,
        lastMessageTs: Math.floor(new Date('2024-01-02T03:06:00').getTime() / 1000),
        formatId: 'whatsapp-native',
      },
    ])
    const sessionDb = database.getDatabase(sessionDatabaseFilename('whatsapp-session'))
    assert.deepEqual(sessionDb?.prepare('SELECT sender_account_name, content FROM message ORDER BY id').all(), [
      { sender_account_name: 'Alice', content: 'hello whatsapp' },
      { sender_account_name: 'Bob', content: 'second message' },
      { sender_account_name: '系统消息', content: 'Alice changed the group description' },
    ])
    database.dispose()
  })

  it('detects and imports a WeFlow JSON source through the browser runtime', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'weflow-session',
      now: () => 100,
    })
    const fixture = source('Project Team.json', {
      weflow: { version: '1.0.0', exportedAt: 1_704_164_645 },
      session: {
        wxid: 'project-team@chatroom',
        nickname: 'Project Team',
        displayName: 'Project Team',
        type: '群聊',
      },
      avatars: {
        alice: 'data:image/jpeg;base64,ALICE',
      },
      messages: [
        {
          localId: 1,
          createTime: 1_704_164_645,
          type: '文本消息',
          content: 'hello weflow',
          isSend: 1,
          senderUsername: 'alice',
          senderDisplayName: 'Alice',
          senderAvatarKey: 'alice',
        },
        ...[2, 4].map((localId) => ({
          localId,
          createTime: '1704164646',
          type: '图片消息',
          content: '[图片]',
          isSend: 0,
          senderUsername: 'bob',
          senderDisplayName: 'Bob',
          senderAvatarKey: 'bob',
        })),
        {
          localId: 3,
          createTime: null,
          type: '文本消息',
          content: 'invalid timestamp',
          isSend: 0,
          senderUsername: 'invalid-only',
          senderDisplayName: 'Invalid',
        },
      ],
    })

    assert.equal(await runtime.detectFormat(fixture), 'weflow')
    assert.deepEqual(
      runtime.getSupportedFormats().find((format) => format.id === 'weflow'),
      {
        id: 'weflow',
        name: 'WeFlow JSON',
        platform: 'weixin',
        extensions: ['.json'],
      }
    )

    const result = await runtime.importSource(fixture)

    assert.deepEqual(result, {
      sessionId: 'weflow-session',
      formatId: 'weflow',
      messageCount: 3,
      memberCount: 2,
      skippedCount: 1,
    })
    assert.deepEqual(
      (await runtime.listSessions()).map((session) => ({
        name: session.name,
        platform: session.platform,
        type: session.type,
        ownerId: session.ownerId,
        formatId: session.formatId,
      })),
      [
        {
          name: 'Project Team',
          platform: 'weixin',
          type: 'group',
          ownerId: 'alice',
          formatId: 'weflow',
        },
      ]
    )
    const sessionDb = database.getDatabase(sessionDatabaseFilename('weflow-session'))
    assert.deepEqual(sessionDb?.prepare('SELECT sender_account_name, type, content FROM message ORDER BY id').all(), [
      { sender_account_name: 'Alice', type: 0, content: 'hello weflow' },
      { sender_account_name: 'Bob', type: 1, content: '[图片]' },
      { sender_account_name: 'Bob', type: 1, content: '[图片]' },
    ])
    database.dispose()
  })

  it('detects and imports a LINE TXT source while preserving the official group type', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'line-session',
      now: () => 100,
    })
    const fixture = source(
      '[LINE] Project Team.txt',
      [
        '[LINE] Chat history in Project Team',
        'Saved on: 2024/01/03 09:00',
        '',
        '2024.01.02 Tuesday',
        '03:04\tAlice\thello line',
        '03:05\tBob\t[Sticker]',
        '03:06\t\tAlice joined the group',
        '',
      ].join('\n')
    )

    assert.equal(await runtime.detectFormat(fixture), 'line-native')
    assert.deepEqual(
      runtime.getSupportedFormats().find((format) => format.id === 'line-native'),
      {
        id: 'line-native',
        name: 'LINE TXT',
        platform: 'line',
        extensions: ['.txt'],
      }
    )

    const result = await runtime.importSource(fixture)

    assert.deepEqual(result, {
      sessionId: 'line-session',
      formatId: 'line-native',
      messageCount: 3,
      memberCount: 3,
      skippedCount: 0,
    })
    assert.deepEqual(
      (await runtime.listSessions()).map((session) => ({
        name: session.name,
        platform: session.platform,
        type: session.type,
        formatId: session.formatId,
      })),
      [{ name: 'Project Team', platform: 'line', type: 'group', formatId: 'line-native' }]
    )
    const sessionDb = database.getDatabase(sessionDatabaseFilename('line-session'))
    assert.deepEqual(sessionDb?.prepare('SELECT sender_account_name, type, content FROM message ORDER BY id').all(), [
      { sender_account_name: 'Alice', type: 0, content: 'hello line' },
      { sender_account_name: 'Bob', type: 5, content: '[Sticker]' },
      { sender_account_name: '系統', type: 80, content: 'Alice joined the group' },
    ])
    database.dispose()
  })

  it('detects and imports a QQ TXT source through the shared browser parser', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'qq-session',
      now: () => 100,
    })
    const fixture = source(
      'qq-group.txt',
      [
        '消息记录（此消息记录为文本格式，不支持重新导入）',
        '消息对象:Project Team',
        '2024-01-02 03:04:05 【管理员】Alice(10001)',
        'hello qq',
        '2024-01-02 03:05:06 Bob(10002)',
        '[图片]',
        '',
      ].join('\n')
    )

    assert.equal(await runtime.detectFormat(fixture), 'qq-native')
    assert.deepEqual(
      runtime.getSupportedFormats().find((format) => format.id === 'qq-native'),
      {
        id: 'qq-native',
        name: 'QQ TXT',
        platform: 'qq',
        extensions: ['.txt'],
      }
    )

    const result = await runtime.importSource(fixture)

    assert.deepEqual(result, {
      sessionId: 'qq-session',
      formatId: 'qq-native',
      messageCount: 2,
      memberCount: 2,
      skippedCount: 0,
    })
    assert.deepEqual(
      (await runtime.listSessions()).map((session) => ({
        name: session.name,
        platform: session.platform,
        type: session.type,
        formatId: session.formatId,
      })),
      [{ name: 'Project Team', platform: 'qq', type: 'group', formatId: 'qq-native' }]
    )
    const sessionDb = database.getDatabase(sessionDatabaseFilename('qq-session'))
    assert.deepEqual(sessionDb?.prepare('SELECT sender_account_name, type, content FROM message ORDER BY id').all(), [
      { sender_account_name: 'Alice', type: 0, content: 'hello qq' },
      { sender_account_name: 'Bob', type: 1, content: '[图片]' },
    ])
    database.dispose()
  })

  it('detects and imports a Telegram single-chat JSON source through the shared browser parser', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'telegram-session',
      now: () => 100,
    })
    const fixture = source(
      'result.json',
      JSON.stringify({
        name: 'Project Team',
        type: 'private_group',
        id: 4242,
        messages: [
          {
            id: 1,
            type: 'message',
            date: '2024-01-02T03:04:05',
            date_unixtime: '1704164645',
            from: 'Alice',
            from_id: 'user10001',
            text: 'hello telegram',
          },
          {
            id: 2,
            type: 'message',
            date: '2024-01-02T03:05:06',
            date_unixtime: '1704164706',
            from: 'Bob',
            from_id: 'user10002',
            text: 'photo caption',
            photo: 'photos/photo_1.jpg',
            reply_to_message_id: 1,
          },
        ],
      })
    )

    assert.equal(await runtime.detectFormat(fixture), 'telegram-native-single')
    assert.deepEqual(
      runtime.getSupportedFormats().find((format) => format.id === 'telegram-native-single'),
      {
        id: 'telegram-native-single',
        name: 'Telegram JSON',
        platform: 'telegram',
        extensions: ['.json'],
      }
    )

    const result = await runtime.importSource(fixture)

    assert.deepEqual(result, {
      sessionId: 'telegram-session',
      formatId: 'telegram-native-single',
      messageCount: 2,
      memberCount: 2,
      skippedCount: 0,
    })
    assert.deepEqual(
      (await runtime.listSessions()).map((session) => ({
        name: session.name,
        platform: session.platform,
        type: session.type,
        groupId: session.groupId,
        formatId: session.formatId,
      })),
      [
        {
          name: 'Project Team',
          platform: 'telegram',
          type: 'group',
          groupId: '4242',
          formatId: 'telegram-native-single',
        },
      ]
    )
    const sessionDb = database.getDatabase(sessionDatabaseFilename('telegram-session'))
    assert.deepEqual(
      sessionDb
        ?.prepare(
          'SELECT platform_message_id, sender_account_name, type, content, reply_to_message_id FROM message ORDER BY id'
        )
        .all(),
      [
        {
          platform_message_id: '1',
          sender_account_name: 'Alice',
          type: 0,
          content: 'hello telegram',
          reply_to_message_id: null,
        },
        {
          platform_message_id: '2',
          sender_account_name: 'Bob',
          type: 1,
          content: '[photo] photo caption',
          reply_to_message_id: '1',
        },
      ]
    )
    database.dispose()
  })

  it('scans a Telegram full export and imports selected chats into isolated session databases', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const ids = ['telegram-alice', 'telegram-team']
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => ids.shift() ?? 'unexpected',
      now: () => 100,
    })
    const fixture = source('result.json', {
      about: 'This file was exported by Telegram Desktop.',
      chats: {
        list: [
          {
            name: 'Alice',
            type: 'personal_chat',
            id: 10001,
            messages: [
              {
                id: 1,
                type: 'message',
                date: '2024-01-02T03:04:05',
                date_unixtime: '1704164645',
                from: 'Alice',
                from_id: 'user10001',
                text: 'hello alice',
              },
            ],
          },
          {
            name: 'Project Team',
            type: 'private_group',
            id: 4242,
            messages: [
              {
                id: 2,
                type: 'message',
                date: '2024-01-02T03:05:06',
                date_unixtime: '1704164706',
                from: 'Bob',
                from_id: 'user10002',
                text: 'hello team',
              },
            ],
          },
        ],
      },
    })

    assert.equal(await runtime.detectFormat(fixture), 'telegram-native')
    assert.deepEqual(
      runtime.getSupportedFormats().find((format) => format.id === 'telegram-native'),
      {
        id: 'telegram-native',
        name: 'Telegram JSON',
        platform: 'telegram',
        extensions: ['.json'],
        multiChat: true,
      }
    )
    assert.deepEqual(await runtime.scanMultiChatSource(fixture), [
      { index: 0, name: 'Alice', type: 'personal_chat', id: 10001, messageCount: 1 },
      { index: 1, name: 'Project Team', type: 'private_group', id: 4242, messageCount: 1 },
    ])

    const alice = await runtime.importSource(fixture, { formatId: 'telegram-native', chatIndex: 0 })
    const team = await runtime.importSource(fixture, { formatId: 'telegram-native', chatIndex: 1 })

    assert.equal(alice.sessionId, 'telegram-alice')
    assert.equal(team.sessionId, 'telegram-team')
    assert.deepEqual(
      (await runtime.listSessions()).map((session) => ({ id: session.id, name: session.name })),
      [
        { id: 'telegram-team', name: 'Project Team' },
        { id: 'telegram-alice', name: 'Alice' },
      ]
    )
    assert.deepEqual(
      database.getDatabase(sessionDatabaseFilename('telegram-alice'))?.prepare('SELECT content FROM message').all(),
      [{ content: 'hello alice' }]
    )
    assert.deepEqual(
      database.getDatabase(sessionDatabaseFilename('telegram-team'))?.prepare('SELECT content FROM message').all(),
      [{ content: 'hello team' }]
    )

    await runtime.deleteSession('telegram-alice')
    assert.ok(database.getDatabase(sessionDatabaseFilename('telegram-team')))
    assert.equal(database.getDatabase(sessionDatabaseFilename('telegram-alice')), undefined)
    database.dispose()
  })

  it('removes the catalog row and generated session database after a write failure', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'failed-session',
      now: () => 100,
    })
    database.failOnFilename = sessionDatabaseFilename('failed-session')

    await assert.rejects(
      runtime.importSource(source('failed.json', chat('Failed', 'alice', 1)), { formatId: 'chatlab' }),
      /simulated database write failure/
    )

    database.failOnFilename = undefined
    assert.deepEqual(await runtime.listSessions(), [])
    assert.equal(database.getDatabase(sessionDatabaseFilename('failed-session')), undefined)
    database.dispose()
  })

  it('cleans an interrupted import on the next catalog read and supports cancellation before writing', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'cancelled-session',
      now: () => 100,
    })
    let cancel = false

    await assert.rejects(
      runtime.importSource(source('cancelled.json', chat('Cancelled', 'alice', 1)), {
        formatId: 'chatlab',
        onProgress: (progress) => {
          if (progress.stage === 'catalog') cancel = true
        },
        checkCancelled: () => {
          if (cancel) throw new Error('cancelled')
        },
      }),
      /cancelled/
    )
    assert.deepEqual(await runtime.listSessions(), [])
    assert.equal(database.getDatabase(sessionDatabaseFilename('cancelled-session')), undefined)

    await database.withDatabase(sessionDatabaseFilename('interrupted-session'), CHAT_DB_TABLES, () => undefined)
    const catalog = new BrowserSessionCatalog(database)
    await catalog.beginImport({
      id: 'interrupted-session',
      name: 'Interrupted',
      platform: 'unknown',
      type: 'group',
      importedAt: 100,
      messageCount: 0,
      memberCount: 0,
      groupId: null,
      groupAvatar: null,
      ownerId: null,
      lastMessageTs: null,
      formatId: 'chatlab',
    })

    assert.deepEqual(await runtime.listSessions(), [])
    assert.equal(database.getDatabase(sessionDatabaseFilename('interrupted-session')), undefined)
    database.dispose()
  })

  it('connects the hourly query and preserves the missing-session guard', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'query-session',
      now: () => 100,
    })
    const timestamp = 1_700_000_000

    await runtime.importSource(source('query.json', chat('Query', 'alice', timestamp)), { formatId: 'chatlab' })
    const hourly = await runtime.getHourlyActivity('query-session')

    assert.ok(hourly.length > 0)

    const filenamesBeforeMissingQuery = await database.getDatabaseFilenames()
    await assert.rejects(runtime.getHourlyActivity('missing-session'), /Session missing-session was not found/)
    assert.deepEqual(await database.getDatabaseFilenames(), filenamesBeforeMissingQuery)
    database.dispose()
  })

  it('calculates private achievements from full messages across SQL pages and limits recap evidence to its year', async () => {
    const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    let i = 0
    const runtime = new BrowserSessionRuntime(db, { createSessionId: () => 'award-' + ++i })
    const start = new Date(2024, 11, 30, 10).getTime() / 1000
    const line = (timestamp: number, sender: string, content: string) => ({
      sender,
      accountName: sender,
      timestamp,
      type: 0,
      content,
    })
    const messages = [
      ...Array.from({ length: 999 }, (_, i) => line(start + i, i % 2 ? 'B' : 'A', 'hello ' + i)),
      line(start + 86400, 'A', 'XDDDDDDDDDD'),
      line(start + 86401, 'B', '秘密'.repeat(501)),
      line(start + 172800, 'A', 'a'),
      line(start + 172801, 'B', 'b'),
    ]
    async function load(type: string, third = false) {
      return runtime.importSource(
        source('test.json', {
          chatlab: { version: '1', exportedAt: start + 180000 },
          meta: { name: 'Test', platform: 'wechat', type, ownerId: 'A' },
          members: (third ? ['A', 'B', 'C'] : ['A', 'B']).map((platformId) => ({
            platformId,
            accountName: platformId,
          })),
          messages: third ? [...messages, line(start + 172802, 'C', 'c')] : messages,
        }),
        { formatId: 'chatlab' }
      )
    }
    const { sessionId } = await load('private')
    const annual = await runtime.getPrivateAchievements(sessionId, 2024)
    const ids = new Set(annual.awards.map((a) => a.id))
    for (const id of ['C011', 'C018', 'H091', 'P023', 'P114', 'M081']) assert.ok(ids.has(id), id)
    assert.ok(!ids.has('C001') && !ids.has('P024'))
    assert.ok(!JSON.stringify(annual).includes('秘密'))
    const anchor = annual.awards.find((a) => a.id === 'H091')?.messageId
    assert.ok(anchor)
    const context = await runtime.getAchievementContext(sessionId, anchor)
    assert.equal(context.find((m) => m.id === anchor)?.content, 'XDDDDDDDDDD')
    assert.ok(context.length <= 7)
    assert.deepEqual(await runtime.getAchievementContext(sessionId, -1), [])
    const all = await runtime.getPrivateAchievements(sessionId)
    assert.ok(all.awards.some((a) => a.id === 'C001'))
    assert.equal(all.awards.find((a) => a.id === 'P114')?.person, all.members.indexOf('B'))
    await assert.rejects(
      runtime.getPrivateAchievements(sessionId, 2023, () => {
        throw new Error('cancelled')
      }),
      /cancelled/
    )
    const group = await load('group')
    await assert.rejects(runtime.getPrivateAchievements(group.sessionId), /Private session/)
    await assert.rejects(runtime.getAchievementContext(group.sessionId, anchor), /Private session/)
    const third = await load('private', true)
    assert.equal((await runtime.getPrivateAchievements(third.sessionId)).awards.length, 0)
  })
  it('keeps only real alternating runs, distinct reply targets and cross-segment links in a private recap', async () => {
    const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    let n = 0
    const runtime = new BrowserSessionRuntime(db, { createSessionId: () => 'moment-' + ++n })
    const start = new Date(2024, 1, 1, 12).getTime() / 1000
    const line = (i: number, sender: string, type = 0, replyToMessageId?: string, content = 'private') => ({
      timestamp: start + i,
      sender,
      accountName: sender,
      type,
      content,
      platformMessageId: String(i),
      replyToMessageId,
    })
    const run = async (messages: ReturnType<typeof line>[]) => {
      const { sessionId } = await runtime.importSource(
        source('moments.json', {
          chatlab: { version: '1', exportedAt: start + 20000 },
          meta: { name: 'test', type: 'private', platform: 'wechat' },
          messages,
        }),
        { formatId: 'chatlab' }
      )
      return runtime.getPrivateAchievements(sessionId, 2024)
    }
    const alternating = Array.from({ length: 24 }, (_, i) => line(i, i % 2 ? 'B' : 'A', 5))
    const targets = Array.from({ length: 8 }, (_, i) => line(i + 100, 'B'))
    const url = 'https://example.org/article?id=1'
    const neg = await run([
      ...alternating.slice(0, 20),
      line(20, 'B', 5),
      line(21, 'A', 5),
      line(22, 'B', 1),
      ...targets,
      ...targets.map((_, i) => line(i + 200, 'A', 0, '100')),
      line(3000, 'A', 0, undefined, url),
      line(3010, 'B', 0, undefined, url),
      line(6000, 'A', 0, undefined, url + '2'),
    ])
    assert.equal(neg.moments?.stickers, undefined)
    assert.equal(neg.moments?.replies, undefined)
    assert.equal(neg.moments?.link, undefined)
    const seen = await run([
      ...alternating,
      ...targets,
      ...targets.map((m, i) => line(i + 200, 'A', 0, m.platformMessageId)),
      line(3000, 'B', 0, undefined, url + '&utm_source=private'),
      line(6000, 'B', 0, undefined, url),
      line(9000, 'A', 0, undefined, url),
    ])
    const a = seen.members.indexOf('A')
    assert.deepEqual(seen.moments?.stickers, { first: a, count: 24, startTs: start, endTs: start + 23, medal: true })
    assert.deepEqual(seen.moments?.link, { first: 1 - a, sent: start + 3000, returned: start + 9000 })
    assert.deepEqual(seen.moments?.replies, {
      kind: 'batch',
      person: a,
      medal: true,
      edges: targets.slice(0, 5).map((m) => [m.timestamp, m.timestamp + 100]),
    })
    assert.doesNotMatch(JSON.stringify(seen.moments), /example\.org|private/)
    const chain = await run(
      Array.from({ length: 9 }, (_, i) => line(i, i % 2 ? 'B' : 'A', 0, i ? String(i - 1) : undefined))
    )
    assert.equal(chain.moments?.replies?.kind, 'chain')
    assert.equal(chain.moments?.replies?.edges.length, 8)
    assert.equal(chain.moments?.replies?.medal, false)
    db.dispose()
  })

  it('dates the tenth shower return by the same sender’s next message, including across New Year', async () => {
    const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    const runtime = new BrowserSessionRuntime(db)
    const ts = (day: number, hour: number) => new Date(2023, 11, day, hour).getTime() / 1000
    const line = (d: number, h: number, sender = 'A', content = 'ok') => ({
      timestamp: ts(d, h),
      sender,
      accountName: sender,
      type: 0,
      content,
    })
    const bath = (d: number, h = 21) => line(d, h, 'A', '我去洗澡')
    const { sessionId } = await runtime.importSource(
      source('days.json', {
        chatlab: { version: '1', exportedAt: ts(35, 10) },
        meta: { name: 'test', type: 'private', platform: 'wechat' },
        messages: [
          ...Array.from({ length: 9 }, (_, i) => [bath(i + 1), line(i + 2, 8)]).flat(),
          bath(12),
          line(12, 23),
          line(13, 8),
          bath(14, 22),
          line(15, 8),
          bath(16),
          line(17, 8, 'B'),
          line(18, 8),
          bath(31),
          line(31, 22, 'B'),
          line(32, 8),
          bath(33),
          line(34, 8),
        ],
      }),
      { formatId: 'chatlab' }
    )
    const prior = await runtime.getPrivateAchievements(sessionId, 2023)
    assert.equal(prior.moments?.shower, undefined)
    const recap = await runtime.getPrivateAchievements(sessionId, 2024)
    assert.deepEqual(recap.moments?.shower, {
      person: recap.members.indexOf('A'),
      said: ts(31, 21),
      returned: ts(32, 8),
    })
    assert.equal(recap.awards.find((a) => a.id === 'P140')?.value, 11)
    assert.equal((await runtime.getPrivateAchievements(sessionId)).moments, undefined)
    db.dispose()
  })

  it('reuses separate annual and lifetime achievements after restart and recovers from stale or broken cache entries', async () => {
    const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    const runtime = new BrowserSessionRuntime(db)
    const input = chat('Cache', 'alice', 1704500000)
    input.meta.type = 'private'
    input.messages.push({ ...input.messages[0], sender: 'bob', accountName: 'bob', timestamp: 1704500010 })
    const { sessionId } = await runtime.importSource(source('chat.json', input), { formatId: 'chatlab' })
    const all = await runtime.getPrivateAchievements(sessionId)
    const annual = await runtime.getPrivateAchievements(sessionId, 2024)
    const sql = db.getDatabase(sessionDatabaseFilename(sessionId))!
    const reload = (year?: number) => new BrowserSessionRuntime(db).getPrivateAchievements(sessionId, year)
    // Distinct markers prove the results were restored rather than recomputed.
    for (const [scope, result] of [
      ['all', all],
      ['2024', annual],
    ] as const) {
      sql
        .prepare('UPDATE browser_analysis_cache SET result = ? WHERE scope = ?')
        .run(JSON.stringify({ ...result, members: [scope, 'bob'] }), scope)
    }
    await runtime.renameSession(sessionId, 'Renamed')
    assert.equal((await reload()).members[0], 'all')
    assert.equal((await reload(2024)).members[0], '2024')
    sql.exec("UPDATE browser_analysis_cache SET fingerprint = 'old' WHERE scope = 'all'")
    assert.deepEqual(await reload(), all)
    sql.exec("UPDATE browser_analysis_cache SET result = 'invalid'")
    assert.deepEqual(await reload(2024), annual)
    sql.exec(`CREATE TRIGGER reject_cache BEFORE INSERT ON browser_analysis_cache
      BEGIN SELECT RAISE(ABORT, 'write failed'); END`)
    assert.deepEqual(await reload(), all)
    db.dispose()
  })

  it('distinguishes genuine Telegram timestamps and reply chains from minute-only LINE records', async () => {
    const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    let i = 0
    const runtime = new BrowserSessionRuntime(db, { createSessionId: () => 'source-' + ++i })
    const line = await runtime.importSource(
      source(
        '[LINE] Alice.txt',
        [
          '[LINE] Chat history with Alice',
          'Saved on: 2024/01/03 09:00',
          '',
          '2024.01.02 Tuesday',
          '11:11	Alice	早安',
          '11:11	Bob	早安',
          '',
        ].join('\n')
      )
    )
    const awards = await runtime.getPrivateAchievements(line.sessionId)
    assert.ok(awards.awards.some((a) => a.id === 'H008'))
    assert.ok(!awards.awards.some((a) => a.id === 'H060'))
    assert.equal((await runtime.getPrivateAchievements(line.sessionId, 2024)).moments?.sync, undefined)
    const ts = new Date(2024, 0, 2, 11, 11, 20).getTime() / 1000
    const tg = await runtime.importSource(
      source('result.json', {
        name: 'Test',
        type: 'personal_chat',
        id: 12345,
        messages: Array.from({ length: 9 }, (_, i) => ({
          id: i + 1,
          type: 'message',
          date: '2024-01-02T11:11:20',
          date_unixtime: String(ts + Math.max(0, i - 1)),
          from: i % 2 ? 'Alice' : 'Bob',
          from_id: i % 2 ? 'user10001' : 'user10002',
          text: 'hello ' + i,
          reply_to_message_id: i || undefined,
        })),
      })
    )
    const result = await runtime.getPrivateAchievements(tg.sessionId)
    assert.ok(result.awards.some((a) => a.id === 'H060'))
    assert.ok(result.awards.some((a) => a.id === 'M072'))
  })
  it('distinguishes a two-sided year change, midnight and independent seconds without using message order', async () => {
    const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    let n = 0
    const runtime = new BrowserSessionRuntime(db, { createSessionId: () => 'seconds-' + ++n })
    const midnight = new Date(2024, 0, 1).getTime() / 1000
    const read = async (offsets: number[], telegram = true) => {
      const messages = offsets.map((s, i) => ({
        id: i + 1,
        type: 'message',
        date: new Date((midnight + s) * 1000).toISOString(),
        date_unixtime: String(midnight + s),
        from: i % 2 ? 'B' : 'A',
        from_id: i % 2 ? 'user10001' : 'user10002',
        text: 'note ' + i,
      }))
      const input = telegram
        ? { name: 'Sample', type: 'personal_chat', id: 12345, messages }
        : {
            chatlab: { version: '1', exportedAt: midnight + 1000 },
            meta: { name: 'Sample', platform: 'wechat', type: 'private' },
            messages: messages.map((m) => ({
              sender: m.from,
              accountName: m.from,
              timestamp: Number(m.date_unixtime),
              type: 0,
              content: m.text,
            })),
          }
      const { sessionId } = await runtime.importSource(source('result.json', input))
      return (await runtime.getPrivateAchievements(sessionId, 2024)).moments!
    }
    const windows = await read([-600, -60, 0, 0], false)
    assert.deepEqual(windows.newYear, { kind: 'windows', before: [1, 1], after: [1, 1], medal: true })
    assert.equal(windows.sync, undefined)
    assert.equal((await read([-601, -1, 0, 599])).newYear, undefined)
    assert.equal((await read([-600, -1, 0, 600])).newYear, undefined)
    for (const start of [[], [-600, -1]]) {
      const exact = await read([...start, 0, 0, 0, 0])
      assert.deepEqual(exact.newYear, { kind: 'midnight', medal: true })
      assert.equal(exact.sync, undefined)
    }
    const other = await read([-600, -1, 55, 55, 660, 660, 660, 660, 840, 840])
    assert.deepEqual(other.sync, { kind: 'same', time: midnight + 840, count: 2 })
    for (const [gap, delta] of [
      [86400, 1],
      [86401, 3],
      [86401, 1],
      [86401, 2],
    ]) {
      const first = 3 * 86400 + 59
      const { sync } = await read([first - gap, first, first + delta])
      if (gap === 86400 || delta > 2) assert.equal(sync, undefined)
      else
        assert.deepEqual(sync, {
          kind: 'close',
          previous: midnight + first - gap,
          first: 1,
          time: midnight + first,
          reply: midnight + first + delta,
        })
    }
    db.dispose()
  })
  it('keeps the first and last lines and samples intervening months in order without repeating short chats', async () => {
    const database = new MemoryWorkspaceDatabase(await sqlite3InitModule())
    const runtime = new BrowserSessionRuntime(database, { createSessionId: () => 'recap' })
    const startTs = new Date(2025, 0, 1).getTime() / 1000
    const june = new Date(2025, 5, 1).getTime() / 1000
    const endTs = new Date(2026, 0, 1).getTime() / 1000 - 1
    const line = (timestamp: number, content: string) => ({
      sender: 'alice',
      accountName: 'Alice',
      timestamp,
      type: 0,
      content,
    })
    await runtime.importSource(
      source('recap.json', {
        chatlab: { version: '1', exportedAt: endTs + 2 },
        meta: { name: 'Recap', platform: 'wechat', type: 'private', ownerId: 'alice' },
        members: [{ platformId: 'alice', accountName: 'Alice' }],
        messages: [
          line(startTs - 1, 'previous'),
          line(startTs, 'hello'),
          line(startTs + 1, '[图片]'),
          line(startTs + 2, '[系统消息] notice'),
          line(startTs + 3, 'reply'),
          ...Array.from({ length: 100 }, (_, i) => line(startTs + 4 + i, 'January ' + i)),
          line(june, 'June'),
          ...Array.from({ length: 100 }, (_, i) => line(endTs - 100 + i, 'December ' + i)),
          line(endTs, 'bye'),
          line(endTs + 1, 'next'),
        ],
      }),
      { formatId: 'chatlab' }
    )

    const recap = await runtime.getReportMessages('recap', { startTs, endTs })
    assert.equal(recap[0].content, 'hello')
    assert.equal(recap.at(-1)?.content, 'bye')
    assert.ok(recap.some((row) => row.content === 'June'))
    assert.ok(recap.length < 204)
    assert.ok(recap.every((row, i) => !i || row.timestamp > recap[i - 1].timestamp))
    const short = await runtime.getReportMessages('recap', { startTs, endTs: startTs + 3 })
    assert.deepEqual(
      short.map((m) => m.content),
      ['hello', 'reply']
    )
    const requested = [short[1].id, recap.at(-1)!.id] as const
    const lines = await runtime.getReportMessages('recap', { startTs, endTs, messageIds: requested })
    assert.deepEqual(
      lines.map((m) => m.content),
      ['reply', 'bye']
    )
    const bounded = await runtime.getReportMessages('recap', { startTs, endTs: june, messageIds: requested })
    assert.deepEqual(
      bounded.map((m) => m.content),
      ['reply']
    )
    const topics = await runtime.getWordFrequency(
      'recap',
      { locale: 'en-US', timeFilter: { startTs, endTs } },
      { includeMonthlyTopics: true }
    )
    assert.deepEqual(topics.monthlyTopics?.[0], ['january'])
    assert.deepEqual(topics.monthlyTopics?.[5], [])
    assert.deepEqual(topics.monthlyTopics?.[11], ['december'])
    assert.equal(topics.words.find(({ word }) => word === 'january')?.count, 100)
    database.dispose()
  })

  it('connects the member activity query and preserves the missing-session guard', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'member-query-session',
      now: () => 100,
    })
    const timestamp = 1_700_000_000
    const fixture = {
      chatlab: { version: '1', exportedAt: timestamp },
      meta: { name: 'Member Query', platform: 'wechat', type: 'group', ownerId: 'alice' },
      members: [
        { platformId: 'alice', accountName: 'Alice' },
        { platformId: 'bob', accountName: 'Bob' },
      ],
      messages: [
        { sender: 'alice', accountName: 'Alice', timestamp, type: 0, content: 'one' },
        { sender: 'alice', accountName: 'Alice', timestamp: timestamp + 1, type: 0, content: 'two' },
        { sender: 'bob', accountName: 'Bob', timestamp: timestamp + 2, type: 0, content: 'three' },
      ],
    }

    await runtime.importSource(source('member-query.json', fixture), { formatId: 'chatlab' })

    const ranking = await runtime.getMemberActivity('member-query-session')
    assert.ok(ranking.length > 0)

    const filenamesBeforeMissingQuery = await database.getDatabaseFilenames()
    await assert.rejects(runtime.getMemberActivity('missing-session'), /Session missing-session was not found/)
    assert.deepEqual(await database.getDatabaseFilenames(), filenamesBeforeMissingQuery)
    database.dispose()
  })

  it('connects the message type query and preserves the missing-session guard', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'message-type-query-session',
      now: () => 100,
    })
    const timestamp = 1_700_000_000
    const fixture = {
      chatlab: { version: '1', exportedAt: timestamp },
      meta: { name: 'Message Type Query', platform: 'wechat', type: 'group', ownerId: 'alice' },
      members: [{ platformId: 'alice', accountName: 'Alice' }],
      messages: [
        { sender: 'alice', accountName: 'Alice', timestamp, type: 0, content: 'one' },
        { sender: 'alice', accountName: 'Alice', timestamp: timestamp + 1, type: 1, content: '[image]' },
        { sender: 'alice', accountName: 'Alice', timestamp: timestamp + 2, type: 1, content: '[image]' },
      ],
    }

    await runtime.importSource(source('message-type-query.json', fixture), { formatId: 'chatlab' })

    const distribution = await runtime.getMessageTypeDistribution('message-type-query-session')
    assert.ok(distribution.length > 0)

    const filenamesBeforeMissingQuery = await database.getDatabaseFilenames()
    await assert.rejects(runtime.getMessageTypeDistribution('missing-session'), /Session missing-session was not found/)
    assert.deepEqual(await database.getDatabaseFilenames(), filenamesBeforeMissingQuery)
    database.dispose()
  })

  it('connects the overview query group and preserves the missing-session guard', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'overview-query-session',
      now: () => 100,
    })
    const firstTimestamp = Math.floor(new Date(2024, 0, 2, 10, 0, 0).getTime() / 1000)
    const secondTimestamp = Math.floor(new Date(2024, 0, 3, 10, 0, 0).getTime() / 1000)
    const fixture = {
      chatlab: { version: '1', exportedAt: firstTimestamp },
      meta: { name: 'Overview Query', platform: 'wechat', type: 'private', ownerId: 'alice' },
      members: [{ platformId: 'alice', accountName: 'Alice' }],
      messages: [
        { sender: 'alice', accountName: 'Alice', timestamp: firstTimestamp, type: 0, content: 'one' },
        { sender: 'alice', accountName: 'Alice', timestamp: firstTimestamp + 1, type: 0, content: 'two' },
        { sender: 'alice', accountName: 'Alice', timestamp: secondTimestamp, type: 0, content: 'three' },
      ],
    }

    await runtime.importSource(source('overview-query.json', fixture), { formatId: 'chatlab' })

    const [daily, weekday, timeRange, years, lengthDistribution, textStats, longMessageCount, percentiles] =
      await Promise.all([
        runtime.getDailyActivity('overview-query-session'),
        runtime.getWeekdayActivity('overview-query-session'),
        runtime.getTimeRange('overview-query-session'),
        runtime.getAvailableYears('overview-query-session'),
        runtime.getMessageLengthDistribution('overview-query-session'),
        runtime.getTextStats('overview-query-session'),
        runtime.getLongMessageCount('overview-query-session'),
        runtime.getTextLengthPercentiles('overview-query-session'),
      ])
    assert.deepEqual(
      daily.map((day) => [day.messageCount, day.textCount, day.characterCount]),
      [
        [2, 2, 6],
        [1, 1, 5],
      ]
    )
    assert.ok(weekday.some((item) => item.messageCount > 0))
    const distribution = await runtime.getTimeDistribution('overview-query-session', { endTs: firstTimestamp + 1 })
    assert.equal(
      distribution.heatmap.reduce((total, [, , count]) => total + count, 0),
      2
    )
    if (!timeRange) assert.fail('time range query should return imported session bounds')
    assert.ok(timeRange.start && timeRange.end)
    assert.ok(years.length > 0)
    assert.ok(lengthDistribution.detail.length > 0)
    assert.ok(textStats.textCount > 0)
    assert.equal(typeof longMessageCount, 'number')
    assert.equal(typeof percentiles.p50, 'number')

    const filenamesBeforeMissingQuery = await database.getDatabaseFilenames()
    await assert.rejects(runtime.getDailyActivity('missing-session'), /Session missing-session was not found/)
    assert.deepEqual(await database.getDatabaseFilenames(), filenamesBeforeMissingQuery)
    database.dispose()
  })

  it('computes owner time investment across Browser Runtime session databases', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'time-investment-session',
      now: () => 100,
    })
    const timestamp = Math.floor(new Date(2024, 0, 2, 10, 0, 0).getTime() / 1000)
    const fixture = {
      chatlab: { version: '1', exportedAt: timestamp },
      meta: { name: 'Time Investment', platform: 'wechat', type: 'private', ownerId: 'alice' },
      members: [
        { platformId: 'alice', accountName: 'Alice' },
        { platformId: 'bob', accountName: 'Bob' },
      ],
      messages: [
        { sender: 'bob', accountName: 'Bob', timestamp: timestamp - 60, type: 0, content: 'trigger' },
        { sender: 'alice', accountName: 'Alice', timestamp, type: 1, content: '[image]' },
        { sender: 'bob', accountName: 'Bob', timestamp: timestamp + 60, type: 0, content: 'reply' },
      ],
    }

    await runtime.importSource(source('time-investment.json', fixture), { formatId: 'chatlab' })

    const result = await runtime.getTimeInvestment({
      mode: 'year',
      year: 2024,
      startTs: Math.floor(new Date(2024, 0, 1).getTime() / 1000),
      endTs: Math.floor(new Date(2024, 11, 31, 23, 59, 59).getTime() / 1000),
    })

    assert.equal(result.metrics?.estimatedSeconds, 180)
    assert.equal(result.sessionRanking[0]?.sessionId, 'time-investment-session')
    assert.equal(result.task.status, 'succeeded')
    database.dispose()
  })

  it('connects the remaining insight queries and builds relationship indexes on demand', async () => {
    const sqlite3 = await sqlite3InitModule()
    const database = new MemoryWorkspaceDatabase(sqlite3)
    const runtime = new BrowserSessionRuntime(database, {
      createSessionId: () => 'insight-query-session',
      now: () => 100,
    })
    const firstTimestamp = Math.floor(new Date(2024, 0, 2, 10, 0, 0).getTime() / 1000)
    const fixture = {
      chatlab: { version: '1', exportedAt: firstTimestamp },
      meta: { name: 'Insight Query', platform: 'wechat', type: 'private', ownerId: 'alice' },
      members: [
        { platformId: 'alice', accountName: 'Alice' },
        { platformId: 'bob', accountName: 'Bob' },
      ],
      messages: [
        { sender: 'alice', accountName: 'Alice', timestamp: firstTimestamp, type: 0, content: 'hello topic @Bob' },
        {
          sender: 'bob',
          accountName: 'Bob',
          timestamp: firstTimestamp + 60,
          type: 0,
          content: 'hello topic',
        },
        {
          sender: 'alice',
          accountName: 'Alice',
          timestamp: firstTimestamp + 4_000,
          type: 0,
          content: 'hello project @Bob',
        },
        {
          sender: 'bob',
          accountName: 'Bob',
          timestamp: firstTimestamp + 4_060,
          type: 0,
          content: 'hello project',
        },
      ],
    }

    await runtime.importSource(source('insight-query.json', fixture), { formatId: 'chatlab' })

    const [monthly, yearly, memberTrend, members, mentions, relationshipGalaxy, clusterGraph, language, wordFrequency] =
      await Promise.all([
        runtime.getMonthlyActivity('insight-query-session'),
        runtime.getYearlyActivity('insight-query-session'),
        runtime.getMemberMonthlyTrend('insight-query-session'),
        runtime.getMembers('insight-query-session'),
        runtime.getMentionAnalysis('insight-query-session'),
        runtime.getGroupRelationshipGalaxy('insight-query-session'),
        runtime.getClusterGraph('insight-query-session'),
        runtime.getLanguagePreferenceAnalysis('insight-query-session', 'en-US'),
        runtime.getWordFrequency('insight-query-session', {
          locale: 'en-US',
          topN: 10,
          minCount: 2,
          posFilterMode: 'all',
          enableStopwords: false,
        }),
      ])
    assert.ok(monthly.length > 0)
    assert.ok(yearly.length > 0)
    assert.ok(memberTrend.length > 0)
    assert.ok(members.length > 0)
    assert.ok(mentions.totalMentions > 0)
    assert.ok(relationshipGalaxy.graph.edges.length > 0)
    assert.equal(relationshipGalaxy.algorithmVersion, 'group-relationship-galaxy-v1')
    assert.ok(clusterGraph.links.length > 0)
    assert.ok(language.members.length > 0)
    assert.ok(wordFrequency.words.length > 0)

    const relationship = await runtime.getRelationshipStats('insight-query-session')
    assert.equal(relationship.hasSessionIndex, true)

    const journey = await runtime.getJourneyStats('insight-query-session')
    assert.equal(journey.hasSessionIndex, true)

    const filenamesBeforeMissingQuery = await database.getDatabaseFilenames()
    await assert.rejects(runtime.getMonthlyActivity('missing-session'), /Session missing-session was not found/)
    assert.deepEqual(await database.getDatabaseFilenames(), filenamesBeforeMissingQuery)
    database.dispose()
  })
})

it('clips annual conversation endpoints and text intervals to the selected year without guessing tied senders', async () => {
  const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
  const runtime = new BrowserSessionRuntime(db, { createSessionId: () => 'annual-turns' })
  const jan = new Date(2024, 0, 1).getTime() / 1000
  const feb = new Date(2024, 1, 1).getTime() / 1000
  const next = new Date(2025, 0, 1).getTime() / 1000
  const line = (timestamp: number, sender: string, type = 0) => ({
    timestamp,
    sender,
    accountName: sender,
    type,
    content: sender + timestamp,
  })
  const messages = [
    line(jan - 10, 'A'),
    line(jan, 'B', 1),
    line(jan + 2, 'A'),
    line(jan + 12, 'B'),
    line(jan + 3600, 'A'),
    line(jan + 3600, 'B'),
    line(jan + 3620, 'A'),
    line(jan + 7200, 'B'),
    line(jan + 7205, 'A'),
    line(jan + 7205, 'B'),
    ...[0, 3600, 7200].flatMap((offset) => [line(feb + offset, 'A'), line(feb + offset + 30, 'B')]),
    line(next - 10, 'A'),
    line(next, 'B'),
  ]
  try {
    const { sessionId } = await runtime.importSource(
      source('annual.json', {
        chatlab: { version: '1', exportedAt: next },
        meta: { name: 'annual', type: 'private', platform: 'wechat' },
        messages,
      }),
      { formatId: 'chatlab' }
    )
    const range = { startTs: jan, endTs: next - 1 }
    const stats = await runtime.getRelationshipStats(sessionId, range, { annualReport: true })
    assert.equal(stats.totalSessions, 7)
    assert.deepEqual(
      stats.members.map((m) => [m.name, m.totalInitiateCount, m.totalCloseCount]),
      [
        ['A', 4, 2],
        ['B', 2, 4],
      ]
    )
    assert.deepEqual(
      stats.responseLatency.map((m) => [m.name, m.avgResponseTime]),
      [['B', 25]]
    )
    assert.deepEqual(
      stats.monthlyResponseLatency.map((m) => [m.month, m.members[0].responseCount]),
      [
        ['2024-02', 3],
        ['2024-01', 1],
      ]
    )
    // The regular analysis still selects whole sessions by start time.
    assert.equal((await runtime.getRelationshipStats(sessionId, range)).totalSessions, 6)
  } finally {
    db.dispose()
  }
})

it('retains confirmed annual achievements after later years and ignores ambiguous order across a page boundary', async () => {
  const db = new MemoryWorkspaceDatabase(await sqlite3InitModule())
  let counter = 0
  const runtime = new BrowserSessionRuntime(db, { createSessionId: () => 'history-' + ++counter })
  const ts = (y: number) => new Date(y, 0, 1, 12).getTime() / 1000
  const line = (timestamp: number, i: number, content: string, type = 0) => ({
    sender: i % 2 ? 'B' : 'A',
    accountName: i % 2 ? 'B' : 'A',
    timestamp,
    content,
    type,
    platformMessageId: String(i),
  })
  const load = (messages: ReturnType<typeof line>[]) =>
    runtime.importSource(
      source('history.json', {
        chatlab: { version: '1', exportedAt: ts(2026) },
        meta: { name: 'history', type: 'private', platform: 'wechat' },
        members: ['A', 'B'].map((platformId) => ({ platformId, accountName: platformId })),
        messages,
      }),
      { formatId: 'chatlab' }
    )
  const messages = [
    ...Array.from({ length: 990 }, (_, i) => line(ts(2018) + i, i * 2, 'unique ' + i)),
    ...Array.from({ length: 30 }, (_, i) => line(ts(2019), 2000 + i, 'tie ' + i)),
    ...Array.from({ length: 40 }, (_, i) => line(ts(2023) + i * 3600, 3000 + i, '週末一起去爬山')),
    line(ts(2023) + 60, 4000, '圖', 1),
    line(ts(2023) + 65, 4001, '看到了'),
    line(ts(2023) + 200000, 4002, 'x'.repeat(4097) + 'y'),
    line(ts(2024), 4004, '週末一起去爬山'),
    line(ts(2024) + 1, 4005, '圖', 1),
    line(ts(2025), 4007, 'end'),
  ]
  const { sessionId } = await load(messages)
  const recap = await runtime.getPrivateAchievements(sessionId, 2023)
  const all = await runtime.getPrivateAchievements(sessionId)
  assert.equal(all.incomplete, false)
  assert.ok(!all.awards.some((a) => a.id === 'M010'))
  for (const id of ['H069', 'M032']) {
    const award = recap.awards.find((a) => a.id === id)
    assert.ok(award, id)
    assert.deepEqual(
      all.awards.find((a) => a.id === id),
      award
    )
  }
  assert.ok(all.awards.some((a) => a.id === 'H014'))
  const transfer = await load([
    ...Array.from({ length: 50 }, (_, i) => line(ts(2023) + i, 2 * i, '[转账] note', 21)),
    ...Array.from({ length: 50 }, (_, i) => line(ts(2023) + 100 + i, 2 * i + 1, '[转账收款] note', 21)),
    line(ts(2023) + 200, 201, 'thanks'),
  ])
  const sent = await runtime.getPrivateAchievements(transfer.sessionId)
  assert.deepEqual(
    sent.awards.filter((a) => a.id === 'P115').map((a) => sent.members[a.person]),
    ['A']
  )
  const damaged = await runtime.importSource(
    source('partial.json', {
      weflow: { version: '1.0.0', exportedAt: ts(2026) },
      session: { wxid: 'bob', displayName: 'Bob', nickname: 'Bob', type: '私聊' },
      messages: [...messages, line(NaN, 5001, 'invalid')].map((m) => ({
        localId: Number(m.platformMessageId) + 1,
        createTime: m.timestamp,
        type: m.type === 1 ? '图片消息' : '文本消息',
        content: m.content,
        isSend: Number(m.sender === 'A'),
        senderUsername: m.sender,
        senderDisplayName: m.sender,
      })),
    }),
    { formatId: 'weflow' }
  )
  assert.ok(damaged.skippedCount)
  const partial = await new BrowserSessionRuntime(db).getPrivateAchievements(damaged.sessionId)
  assert.equal(partial.incomplete, true)
  assert.ok(!partial.awards.some((a) => a.id === 'H069'))
  assert.ok(partial.awards.some((a) => a.id === 'C017'))
  db.dispose()
})
