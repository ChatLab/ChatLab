import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import type { PathProvider } from '@openchatlab/core'
import { DatabaseManager, MergeSessionCache, TempDbWriter, importMergedSession } from '@openchatlab/node-runtime'
import { registerMergeRoutes } from './merge'

const nativeBinding = path.resolve('apps/cli/native/better_sqlite3.node')

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-merge-route-'))
}

function createPathProvider(rootDir: string): PathProvider {
  return {
    getSystemDir: () => rootDir,
    getUserDataDir: () => rootDir,
    getDatabaseDir: () => path.join(rootDir, 'databases'),
    getVectorDir: () => path.join(rootDir, 'vector'),
    getAiDataDir: () => path.join(rootDir, 'ai'),
    getSettingsDir: () => path.join(rootDir, 'settings'),
    getCacheDir: () => path.join(rootDir, 'cache'),
    getTempDir: () => path.join(rootDir, 'temp'),
    getLogsDir: () => path.join(rootDir, 'logs'),
    getDownloadsDir: () => rootDir,
  }
}

test('forwards the session gap threshold when importing merged output', async (t) => {
  const rootDir = makeTempDir()
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))

  const pathProvider = createPathProvider(rootDir)
  const dbManager = new DatabaseManager(pathProvider, { nativeBinding, allowMissingRuntimeForTests: true })
  const mergeSessionCache = new MergeSessionCache(pathProvider, { nativeBinding })
  const { db, tempDbPath } = mergeSessionCache.createTempDatabase('source.json')
  const writer = new TempDbWriter(db)
  writer.writeMeta({ name: 'Source', platform: 'wechat', type: 'private' })
  writer.writeMembers([{ platformId: 'wxid_alice', accountName: 'Alice' }])
  writer.writeMessages([
    {
      senderPlatformId: 'wxid_alice',
      senderAccountName: 'Alice',
      timestamp: 100,
      type: 0,
      content: 'hello',
    },
  ])
  writer.finish()
  const handle = mergeSessionCache.store('source.json', tempDbPath)

  const importing = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let receivedOptions: Parameters<typeof importMergedSession>[2] | undefined
  const app = Fastify()
  registerMergeRoutes(app, {
    dbManager,
    mergeSessionCache,
    async streamImport(_manager, _filePath, options) {
      importing.resolve()
      await release.promise
      receivedOptions = options
      return { sessionId: 'merged-session' }
    },
  })
  await app.ready()
  const pending = app
    .inject({
      method: 'POST',
      url: '/_web/merge/execute',
      payload: {
        handles: [handle],
        outputName: 'Merged',
        andImport: true,
        sessionGapThreshold: 7200,
        expectedMessageCount: 100,
      },
    })
    .then((response) => response)
  await importing.promise
  let closed = false
  const closing = app.close().then(() => {
    closed = true
  })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(closed, false)
  release.resolve()
  const response = await pending
  await closing

  assert.equal(response.statusCode, 200)
  assert.equal(response.json().sessionId, 'merged-session')
  assert.deepEqual(receivedOptions, { sessionGapThreshold: 7200, expectedMessageCount: 1 })
})

test('parses raw exports for merge and releases their previews after execution', async (t) => {
  const root = makeTempDir()
  const paths = createPathProvider(root)
  const dbManager = new DatabaseManager(paths, { nativeBinding, allowMissingRuntimeForTests: true })
  const mergeSessionCache = new MergeSessionCache(paths, { nativeBinding })
  const app = Fastify()
  t.after(async () => {
    await app.close()
    dbManager.closeAll()
    mergeSessionCache.clear()
    fs.rmSync(root, { recursive: true, force: true })
  })
  registerMergeRoutes(app, { dbManager, mergeSessionCache })
  const header = {
    chatlab: { version: '0.0.2', exportedAt: 1700000000 },
    meta: { name: 'Chat', platform: 'wechat', type: 'group' },
  }
  const message = { sender: 'u1', timestamp: 1700000000, type: 0, content: 'hello' }
  const files = {
    'chat.json': JSON.stringify({ ...header, members: [], messages: [{ ...message, accountName: 'Alice' }] }),
    'chat.jsonl':
      [JSON.stringify({ _type: 'header', ...header }), JSON.stringify({ _type: 'message', ...message })].join('\n') +
      '\n',
    'weflow.json': JSON.stringify({
      weflow: { version: '1.0.0' },
      session: { wxid: 'u1', displayName: 'Alice', type: '私聊' },
      messages: [
        {
          localId: 1,
          createTime: message.timestamp,
          type: '文本消息',
          content: message.content,
          isSend: 0,
          senderUsername: 'u1',
          senderDisplayName: 'Alice',
        },
      ],
    }),
  }
  for (const [name, content] of Object.entries(files)) {
    const filePath = path.join(root, name)
    fs.writeFileSync(filePath, content)
    const parsed = await app.inject({ method: 'POST', url: '/_web/merge/parse', payload: { filePath } })
    assert.equal(parsed.statusCode, 200, name + ' ' + parsed.body)
    const { handle, messageCount, memberCount } = parsed.json()
    assert.equal(messageCount, 1)
    assert.equal(memberCount, 1)
    const handles = [handle]
    if (name === 'chat.json') {
      const other = await app.inject({ method: 'POST', url: '/_web/merge/parse', payload: { filePath } })
      const otherHandle = other.json().handle
      assert.ok(otherHandle && otherHandle !== handle)
      const rejected = await app.inject({
        method: 'POST',
        url: '/_web/merge/conflicts',
        payload: { handles: [otherHandle, 'missing'] },
      })
      assert.equal(rejected.statusCode, 404)
      const clear = (payload: { handle?: string }) => app.inject({ method: 'POST', url: '/_web/merge/clear', payload })
      assert.equal((await clear({})).statusCode, 400)
      assert.equal((await clear({ handle: otherHandle })).statusCode, 200)
      assert.equal(mergeSessionCache.openReader(otherHandle), null)
    }
    const conflicts = await app.inject({ method: 'POST', url: '/_web/merge/conflicts', payload: { handles } })
    assert.equal(conflicts.statusCode, 200, conflicts.body)
    assert.equal(conflicts.json().totalMessages, 1)
    if (name === 'chat.json') {
      // If importing is unavailable, the same preview must still be usable for export.
      const unavailable = await app.inject({
        method: 'POST',
        url: '/_web/merge/execute',
        payload: { handles, outputName: 'Merged', andImport: true },
      })
      assert.equal(unavailable.statusCode, 501)
    }
    const result = await app.inject({
      method: 'POST',
      url: '/_web/merge/execute',
      payload: { handles, outputName: 'Merged' },
    })
    assert.equal(result.statusCode, 200, result.body)
    const messages = result.json().data.messages
    assert.equal(messages.length, 1)
    assert.equal(messages[0].content, 'hello')
    if (name === 'chat.jsonl') assert.equal(messages[0].accountName, 'u1')
    assert.equal(mergeSessionCache.openReader(handle), null)
    assert.deepEqual(fs.readdirSync(paths.getTempDir()), [])
    assert.equal(fs.readFileSync(filePath, 'utf8'), content)
  }
})

for (const failure of ['missing', 'write', 'store'] as const) {
  test(`cleans up just the current batch on a second-session failure (${failure})`, async (t) => {
    const root = makeTempDir()
    const paths = createPathProvider(root)
    const dbManager = new DatabaseManager(paths, { nativeBinding, allowMissingRuntimeForTests: true })
    const mergeSessionCache = new MergeSessionCache(paths, { nativeBinding })
    const app = Fastify()
    t.after(async () => {
      await app.close()
      dbManager.closeAll()
      mergeSessionCache.clear()
      fs.rmSync(root, { recursive: true, force: true })
    })
    registerMergeRoutes(app, { dbManager, mergeSessionCache })
    for (const id of ['first', 'second']) {
      const db = dbManager.openRawSessionDatabase(id, { create: true, initializeChatTables: true })
      db.prepare("INSERT INTO meta (name, platform, type, imported_at) VALUES (?, 'wechat', 'group', 1)").run(id)
      db.close()
    }
    const exportSessions = (sessionIds: string[]) =>
      app.inject({ method: 'POST', url: '/_web/sessions/export-for-merge', payload: { sessionIds } })
    const other = await exportSessions(['first'])
    assert.equal(other.statusCode, 200)
    const kept = other.json().handles[0].handle
    const before = fs.readdirSync(paths.getTempDir()).sort()
    const ownHandles: string[] = []
    const store = mergeSessionCache.store.bind(mergeSessionCache)
    mergeSessionCache.store = (name, file) => {
      if (name === 'second' && failure === 'store') throw new Error('cannot register preview')
      const handle = store(name, file)
      ownHandles.push(handle)
      return handle
    }
    if (failure === 'write') {
      const create = mergeSessionCache.createTempDatabase.bind(mergeSessionCache)
      mergeSessionCache.createTempDatabase = (name) => {
        const temp = create(name)
        if (name === 'second')
          temp.db.prepare = () => {
            throw new Error('cannot write preview')
          }
        return temp
      }
    }
    const response = await exportSessions(['first', failure === 'missing' ? 'unknown' : 'second'])
    assert.equal(response.statusCode, failure === 'missing' ? 404 : 500, response.body)
    if (failure !== 'missing') assert.match(response.json().message, /cannot (register|write) preview/)
    assert.deepEqual(fs.readdirSync(paths.getTempDir()).sort(), before)
    for (const handle of ownHandles) assert.equal(mergeSessionCache.openReader(handle), null)
    const existing = mergeSessionCache.openReader(kept)
    assert.ok(existing)
    try {
      assert.equal(existing.reader.getMeta()?.name, 'first')
    } finally {
      existing.reader.close()
    }
    assert.deepEqual(dbManager.listSessionIds().sort(), ['first', 'second'])
  })
}

test('preserves the owner id when exporting existing private sessions for merge', async (t) => {
  const rootDir = makeTempDir()
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))

  const pathProvider = createPathProvider(rootDir)
  const dbManager = new DatabaseManager(pathProvider, { nativeBinding, allowMissingRuntimeForTests: true })
  const mergeSessionCache = new MergeSessionCache(pathProvider, { nativeBinding })
  const db = dbManager.openRawSessionDatabase('private-session', {
    create: true,
    initializeChatTables: true,
  })
  db.prepare('INSERT INTO meta (name, platform, type, imported_at, owner_id) VALUES (?, ?, ?, ?, ?)').run(
    'Private chat',
    'qq',
    'private',
    1_700_000_000,
    'owner'
  )
  const owner = db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run('owner', 'Owner')
  db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)').run('peer', 'Peer')
  db.prepare('INSERT INTO message (sender_id, sender_account_name, ts, type, content) VALUES (?, ?, ?, ?, ?)').run(
    owner.lastInsertRowid,
    'Owner',
    1_700_000_001,
    0,
    'hello'
  )
  db.close()

  const app = Fastify()
  registerMergeRoutes(app, { dbManager, mergeSessionCache })
  await app.ready()
  t.after(() => app.close())

  const exportResponse = await app.inject({
    method: 'POST',
    url: '/_web/sessions/export-for-merge',
    payload: { sessionIds: ['private-session'] },
  })
  assert.equal(exportResponse.statusCode, 200)
  const handles = exportResponse.json().handles as Array<{ handle: string }>

  const mergeResponse = await app.inject({
    method: 'POST',
    url: '/_web/merge/execute',
    payload: { handles: handles.map(({ handle }) => handle), outputName: 'Merged private chat' },
  })

  assert.equal(mergeResponse.statusCode, 200)
  assert.equal(mergeResponse.json().data.meta.ownerId, 'owner')
})

test('keeps every distinct platform message when merging a source with its superset', async (t) => {
  const rootDir = makeTempDir()
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }))

  const pathProvider = createPathProvider(rootDir)
  const dbManager = new DatabaseManager(pathProvider, { nativeBinding, allowMissingRuntimeForTests: true })
  const mergeSessionCache = new MergeSessionCache(pathProvider, { nativeBinding })

  const makeMessages = (count: number) =>
    Array.from({ length: count }, (_, index) => {
      const fallbackCollisionIndex = index < 10 ? Math.floor(index / 2) : index
      return {
        platformMessageId: `message-${index}`,
        senderPlatformId: 'qq-user-1',
        senderAccountName: 'Alice',
        timestamp: 1_700_000_000 + fallbackCollisionIndex,
        type: 0 as const,
        content: index < 10 ? `same-second-content-${fallbackCollisionIndex}` : `message-content-${index}`,
        replyToMessageId: index === 11 ? 'message-10' : undefined,
      }
    })

  const createSession = (sessionId: string, messageCount: number): void => {
    const db = dbManager.openRawSessionDatabase(sessionId, { create: true, initializeChatTables: true })
    db.prepare('INSERT INTO meta (name, platform, type, imported_at) VALUES (?, ?, ?, ?)').run(
      'Source',
      'qq',
      'private',
      1_700_000_000
    )
    const memberResult = db
      .prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)')
      .run('qq-user-1', 'Alice')
    const insertMessage = db.prepare(
      `INSERT INTO message (
         sender_id, sender_account_name, ts, type, content, platform_message_id, reply_to_message_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    for (const message of makeMessages(messageCount)) {
      insertMessage.run(
        memberResult.lastInsertRowid,
        message.senderAccountName,
        message.timestamp,
        message.type,
        message.content,
        message.platformMessageId,
        message.replyToMessageId || null
      )
    }
    db.close()
  }

  createSession('older', 100)
  createSession('newer', 120)

  const app = Fastify()
  registerMergeRoutes(app, { dbManager, mergeSessionCache })
  await app.ready()
  t.after(() => app.close())

  const exportResponse = await app.inject({
    method: 'POST',
    url: '/_web/sessions/export-for-merge',
    payload: { sessionIds: ['older', 'newer'] },
  })
  assert.equal(exportResponse.statusCode, 200)
  const handles = exportResponse.json().handles as Array<{ handle: string }>

  const conflictResponse = await app.inject({
    method: 'POST',
    url: '/_web/merge/conflicts',
    payload: { handles: handles.map(({ handle }) => handle) },
  })
  assert.equal(conflictResponse.statusCode, 200)
  assert.equal(conflictResponse.json().totalMessages, 120)

  const response = await app.inject({
    method: 'POST',
    url: '/_web/merge/execute',
    payload: {
      handles: handles.map(({ handle }) => handle),
      outputName: 'Merged',
    },
  })

  assert.equal(response.statusCode, 200)
  const messages = response.json().data.messages as Array<{
    platformMessageId?: string
    replyToMessageId?: string
  }>
  assert.equal(messages.length, 120)
  assert.equal(new Set(messages.map((message) => message.platformMessageId)).size, 120)
  assert.equal(messages.find((message) => message.platformMessageId === 'message-11')?.replyToMessageId, 'message-10')
})

test('imports reconciled occurrences and replies exactly as selected by the merger', async (t) => {
  const root = makeTempDir()
  const paths = createPathProvider(root)
  const dbManager = new DatabaseManager(paths, { nativeBinding, allowMissingRuntimeForTests: true })
  const mergeSessionCache = new MergeSessionCache(paths, { nativeBinding })
  const app = Fastify()
  t.after(async () => {
    await app.close()
    dbManager.closeAll()
    mergeSessionCache.clear()
    fs.rmSync(root, { recursive: true, force: true })
  })
  registerMergeRoutes(app, { dbManager, mergeSessionCache, streamImport: importMergedSession })
  for (const id of ['first', 'second']) {
    const db = dbManager.openRawSessionDatabase(id, { create: true, initializeChatTables: true })
    try {
      db.prepare(
        "INSERT INTO meta (name,platform,type,group_id,imported_at) VALUES ('Chat','wechat','group','room',1)"
      ).run()
      db.prepare("INSERT INTO member (platform_id,account_name) VALUES ('alice','Alice')").run()
      const insert = db.prepare(
        "INSERT INTO message (sender_id,sender_account_name,ts,type,content,platform_message_id,reply_to_message_id) VALUES (1,'Alice',?,1,'[图片]',?,?)"
      )
      for (let i = 0; i < (id === 'first' ? 2 : 3); i++) insert.run(1700000000, null, null)
      if (id === 'first') {
        insert.run(1700000001, null, null)
        insert.run(1700000001, null, null)
      } else {
        insert.run(1700000001, 'parent', null)
        insert.run(1700000002, 'reply', 'parent')
      }
    } finally {
      db.close()
    }
  }
  const exported = await app.inject({
    method: 'POST',
    url: '/_web/sessions/export-for-merge',
    payload: { sessionIds: ['first', 'second'] },
  })
  const handles = exported.json().handles.map((entry: { handle: string }) => entry.handle)
  const conflicts = await app.inject({ method: 'POST', url: '/_web/merge/conflicts', payload: { handles } })
  assert.equal(conflicts.statusCode, 200)
  const response = await app.inject({
    method: 'POST',
    url: '/_web/merge/execute',
    payload: { handles, outputName: 'Combined', andImport: true, sessionGapThreshold: 7200 },
  })
  assert.equal(response.statusCode, 200, response.body)
  const { sessionId, data } = response.json()
  assert.equal(data.messages.length, 6)
  const db = dbManager.openRawSessionDatabase(sessionId, { readonly: true })
  try {
    const rows = db
      .prepare(
        'SELECT ts,platform_message_id AS id,reply_to_message_id AS reply FROM message ORDER BY ts, platform_message_id'
      )
      .all()
    assert.deepEqual(rows, [
      { ts: 1700000000, id: null, reply: null },
      { ts: 1700000000, id: null, reply: null },
      { ts: 1700000000, id: null, reply: null },
      { ts: 1700000001, id: null, reply: null },
      { ts: 1700000001, id: 'parent', reply: null },
      { ts: 1700000002, id: 'reply', reply: 'parent' },
    ])
    assert.deepEqual(db.prepare('SELECT session_gap_threshold FROM meta').get(), { session_gap_threshold: 7200 })
  } finally {
    db.close()
  }
})

test('removes only the new database when merged messages are missing or IDs conflict', async (t) => {
  const root = makeTempDir()
  const manager = new DatabaseManager(createPathProvider(root), { nativeBinding, allowMissingRuntimeForTests: true })
  t.after(() => {
    manager.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const file = path.join(root, 'merged.json')
  const message = { sender: 'alice', accountName: 'Alice', timestamp: 1700000000, type: 0, content: 'hello' }
  const merged = {
    chatlab: { version: '0.0.2', exportedAt: 1700000000 },
    meta: { name: 'Combined', type: 'group', platform: 'wechat' },
    members: [],
    messages: [message],
  }
  fs.writeFileSync(file, JSON.stringify(merged))
  const first = await importMergedSession(manager, file, { expectedMessageCount: 1 })
  await assert.rejects(importMergedSession(manager, file, { expectedMessageCount: 2 }), /count mismatch/)
  const duplicate = { ...message, platformMessageId: 'duplicate' }
  fs.writeFileSync(file, JSON.stringify({ ...merged, messages: [duplicate, duplicate] }))
  await assert.rejects(importMergedSession(manager, file, { expectedMessageCount: 2 }), /Duplicate merged message ID/)
  assert.deepEqual(manager.listSessionIds(), [first.sessionId])
})
