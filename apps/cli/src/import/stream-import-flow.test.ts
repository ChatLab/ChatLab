import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { CHAT_DB_SCHEMA, type PathProvider } from '@openchatlab/core'
import {
  DatabaseManager,
  IMPORT_IN_PROGRESS_ERROR_KEY,
  createDatabaseManagerAdapter,
  raiseDataDirMinRuntimeVersion,
  readDataDirCompatibilityMeta,
  sessionService,
  withDataDirImportLock,
} from '@openchatlab/node-runtime'
import {
  analyzeIncrementalImport,
  analyzeAutoImport,
  autoImport,
  autoImportBatch,
  incrementalImport,
  streamImport,
} from './stream-import'

const nativeBinding = path.resolve('apps/cli/native/better_sqlite3.node')

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-cli-import-'))
}

function createPathProvider(root: string): PathProvider {
  return {
    getSystemDir: () => root,
    getUserDataDir: () => path.join(root, 'data'),
    getDatabaseDir: () => path.join(root, 'data', 'databases'),
    getVectorDir: () => path.join(root, 'data', 'vector'),
    getAiDataDir: () => path.join(root, 'ai'),
    getSettingsDir: () => path.join(root, 'settings'),
    getCacheDir: () => path.join(root, 'cache'),
    getTempDir: () => path.join(root, 'temp'),
    getLogsDir: () => path.join(root, 'logs'),
    getDownloadsDir: () => path.join(root, 'downloads'),
  }
}

/** Write a minimal valid ChatLab Format JSON to a temp file and return the path. */
function writeTempChatFile(dir: string): string {
  const filePath = path.join(dir, 'test-chat.json')
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1711468800 },
      meta: { name: 'Test Chat', platform: 'qq', type: 'group', groupId: 'group-42' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      // accountName is required by streaming-importer (skipped otherwise)
      messages: [{ sender: 'u1', accountName: 'Alice', timestamp: 1711468800, type: 0, content: 'hello' }],
    })
  )
  return filePath
}

function writeTempDuplicateChatFile(dir: string): string {
  const filePath = path.join(dir, 'duplicate-chat.json')
  const message = { sender: 'u1', accountName: 'Alice', timestamp: 1711468800, type: 0, content: 'hello' }
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1711468800 },
      meta: { name: 'Duplicate Chat', platform: 'qq', type: 'group', groupId: 'duplicate-group' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [message, { ...message }],
    })
  )
  return filePath
}

function writeWeFlowImageExport(dir: string, filename: string, messageCount: number): string {
  const filePath = path.join(dir, filename)
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      weflow: { version: '1.0.0' },
      session: { wxid: 'room@chatroom', displayName: 'Image Room', type: '群聊' },
      messages: Array.from({ length: messageCount }, (_, index) => ({
        localId: index + 1,
        createTime: 1711468800,
        type: '图片消息',
        content: '[图片]',
        isSend: 0,
        senderUsername: 'wxid_alice',
        senderDisplayName: 'Alice',
      })),
    })
  )
  return filePath
}

function writeBatchChatFile(dir: string, filename: string, groupId: string, content: string): string {
  const filePath = path.join(dir, filename)
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1711468800 },
      meta: { name: groupId, platform: 'qq', type: 'group', groupId },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', accountName: 'Alice', timestamp: 1711468800, type: 0, content }],
    })
  )
  return filePath
}

function writeScopedBatchUpdate(dir: string): string {
  const filePath = path.join(dir, 'scoped-update.json')
  fs.writeFileSync(
    filePath,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 1783840200 },
      meta: { name: 'Private chat', platform: 'qq', type: 'private' },
      members: [
        { platformId: '10001', accountName: 'Owner' },
        { platformId: '20002', accountName: 'Peer' },
      ],
      messages: Array.from({ length: 6 }, (_, index) => ({
        sender: index % 2 === 0 ? '20002' : '10001',
        accountName: index % 2 === 0 ? 'Peer' : 'Owner',
        timestamp: 1783840200 + index,
        type: 0,
        content: `message ${index}`,
        platformMessageId: `message-${index}`,
      })),
    })
  )
  return filePath
}

function seedScopedBatchSession(root: string): void {
  const db = new Database(path.join(root, 'data', 'databases', 'scoped-target.db'), { nativeBinding })
  db.exec(CHAT_DB_SCHEMA)
  db.prepare(
    `INSERT INTO meta (name, platform, type, imported_at, schema_version)
     VALUES (?, ?, ?, ?, ?)`
  ).run('Private chat', 'qq', 'private', 1783840200, 6)
  const insertMember = db.prepare('INSERT INTO member (platform_id, account_name) VALUES (?, ?)')
  const peerId = Number(insertMember.run('uid-peer', 'Peer').lastInsertRowid)
  const ownerId = Number(insertMember.run('uid-owner', 'Owner').lastInsertRowid)
  const insertMessage = db.prepare(
    `INSERT INTO message (sender_id, sender_account_name, ts, type, content, platform_message_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  for (let index = 0; index < 5; index++) {
    const isPeer = index % 2 === 0
    insertMessage.run(
      isPeer ? peerId : ownerId,
      isPeer ? 'Peer' : 'Owner',
      1783840200 + index,
      0,
      `message ${index}`,
      `__chatlab_message_scope__0__message-${index}`
    )
  }
  db.close()
}

test('streamImport raises the data directory gate after creating a current-schema database', async () => {
  const root = makeTempDir()
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })

  const chatFile = writeTempChatFile(root)
  const result = await streamImport(manager, chatFile, {
    sessionId: 'test-session',
    sessionGapThreshold: 7200,
    nativeBinding,
  })

  assert.equal(result.success, true)
  const meta = readDataDirCompatibilityMeta(path.join(root, 'data'))
  assert.equal(meta?.minRuntimeVersion, '0.25.1')
  assert.equal(meta?.dataCompatibilityVersion, 1)
  assert.deepEqual(meta?.reasons, ['segment-schema'])

  const db = new Database(path.join(root, 'data', 'databases', 'test-session.db'), {
    readonly: true,
    nativeBinding,
  })
  const sessionMeta = db.prepare('SELECT session_gap_threshold FROM meta LIMIT 1').get() as {
    session_gap_threshold: number | null
  }
  db.close()
  assert.equal(sessionMeta.session_gap_threshold, 7200)
})

test('streamImport re-checks data directory compatibility before raw database writes', async () => {
  const root = makeTempDir()
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const pathProvider = createPathProvider(root)
  raiseDataDirMinRuntimeVersion(pathProvider, {
    minRuntimeVersion: '0.26.0',
    dataCompatibilityVersion: 2,
    reason: 'future-schema',
    runtime: { version: '0.26.0', kind: 'desktop' },
    module: 'future-migration',
    now: () => 1780830000,
  })
  const manager = new DatabaseManager(pathProvider, {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })

  const chatFile = writeTempChatFile(root)
  // DataDirCompatibilityError is thrown before the inner try/catch in streaming-importer,
  // so streamImport propagates it. Normalise to a result shape for assertions.
  const result = await streamImport(manager, chatFile, { sessionId: 'test-session', nativeBinding }).catch(
    (err: Error) => ({ success: false as const, error: err.message })
  )

  assert.equal(result.success, false)
  assert.match(result.error ?? '', /requires runtime version 0\.26\.0 or newer/)
  assert.equal(fs.readdirSync(path.join(root, 'data', 'databases')).filter((name) => name.endsWith('.db')).length, 0)
})

test('autoImport creates once and then incrementally imports the same stable chat', async () => {
  const root = makeTempDir()
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const chatFile = writeTempChatFile(root)

  const created = await autoImport(manager, chatFile, { nativeBinding })
  const incremental = await autoImport(manager, chatFile, { nativeBinding })

  assert.equal(created.success, true)
  assert.equal(created.importMode, 'created')
  assert.equal(incremental.success, true)
  assert.equal(incremental.sessionId, created.sessionId)
  assert.equal(incremental.importMode, 'incremental')
  assert.equal(incremental.matchedBy, 'stable-id')
  assert.equal(incremental.newMessageCount, 0)
  assert.equal(incremental.duplicateCount, 1)
  assert.equal(manager.listSessionIds().length, 1)
})

test('autoImport refreshes the cached list and details when only a silent member is added', async (t) => {
  const root = makeTempDir()
  const paths = createPathProvider(root)
  fs.mkdirSync(paths.getDatabaseDir(), { recursive: true })
  const manager = new DatabaseManager(paths, { nativeBinding, runtime: { version: '0.25.1', kind: 'cli' } })
  t.after(() => {
    manager.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const adapter = createDatabaseManagerAdapter(manager)
  const options: sessionService.ListSessionsOptions = {
    resolveOverview: (db, id) => sessionService.resolveValidatedSessionOverview(db, id, paths.getCacheDir()),
  }
  const file = writeTempChatFile(root)
  const created = await autoImport(manager, file, { nativeBinding })
  assert.ok(created.success && created.sessionId)
  assert.equal(sessionService.listAnalysisSessions(adapter, options)[0].memberCount, 1)

  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  data.members.push({ platformId: 'u2', accountName: 'Bob' })
  fs.writeFileSync(file, JSON.stringify(data))
  const result = await autoImport(manager, file, { nativeBinding })
  assert.equal(result.success, true)
  assert.equal(result.sessionId, created.sessionId)
  assert.equal(result.newMessageCount, 0)
  assert.equal(result.updates?.membersAdded, 1)
  assert.equal(result.session?.memberCount, 2)
  assert.equal(sessionService.listAnalysisSessions(adapter, options)[0].memberCount, 2)
  assert.equal(sessionService.getAnalysisSession(adapter, created.sessionId, options)?.memberCount, 2)

  // A failed timestamp update cannot roll back the roster that already committed.
  const target = manager.openRawSessionDatabase(created.sessionId)
  target.exec(
    "CREATE TRIGGER abort_timestamp BEFORE UPDATE OF imported_at ON meta BEGIN SELECT RAISE(ABORT,'timestamp failed'); END;"
  )
  target.close()
  data.members.push({ platformId: 'u3', accountName: 'Eve' })
  fs.writeFileSync(file, JSON.stringify(data))
  const failed = await incrementalImport(manager, created.sessionId, file, { metaUpdateMode: 'none' })
  assert.equal(failed.failure?.state, 'committed')
  assert.equal(failed.newMessageCount, 0)
  assert.equal(sessionService.listAnalysisSessions(adapter, options)[0].memberCount, 3)
})

test('autoImportBatch holds one lock, coalesces the same target, and preserves independent results', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const first = writeBatchChatFile(root, 'group-a-1.json', 'group-a', 'first')
  const second = writeBatchChatFile(root, 'group-a-2.json', 'group-a', 'second')
  const independent = writeBatchChatFile(root, 'group-b.json', 'group-b', 'independent')
  const progressEvents: Array<{ id: string; event: 'start' | 'progress' | 'complete'; stage?: string }> = []

  const results = await autoImportBatch(
    manager,
    [
      { id: 'a-1', filePath: first },
      { id: 'b', filePath: independent },
      { id: 'a-2', filePath: second },
    ],
    {
      concurrency: 2,
      sessionGapThreshold: 7200,
      onItemStart: (item) => progressEvents.push({ id: item.id, event: 'start' }),
      onItemProgress: (item, _index, progress) =>
        progressEvents.push({ id: item.id, event: 'progress', stage: progress.stage }),
      onItemComplete: (item) => progressEvents.push({ id: item.id, event: 'complete' }),
    }
  )

  assert.deepEqual(
    results.map((result) => result.status),
    ['success', 'success', 'success']
  )
  assert.equal(results[0].status === 'success' && results[0].result.importMode, 'created')
  assert.equal(results[2].status === 'success' && results[2].result.importMode, 'incremental')
  assert.equal(
    results[0].status === 'success' &&
      results[2].status === 'success' &&
      results[0].result.sessionId === results[2].result.sessionId,
    true
  )
  assert.equal(manager.listSessionIds().length, 2)
  for (const itemId of ['a-1', 'b', 'a-2']) {
    const itemEvents = progressEvents.filter((event) => event.id === itemId)
    assert.equal(itemEvents[0]?.event, 'start')
    assert.equal(itemEvents.at(-1)?.event, 'complete')
    assert.equal(
      itemEvents.some(
        (event) => event.event === 'progress' && ['saving', 'indexing', 'done'].includes(event.stage ?? '')
      ),
      true
    )
  }

  const sameTargetId = results[0].status === 'success' ? results[0].result.sessionId! : ''
  const db = manager.openRawSessionDatabase(sameTargetId, { readonly: true })
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM message) AS messages,
         (SELECT session_gap_threshold FROM meta LIMIT 1) AS gapThreshold`
    )
    .get() as { messages: number; gapThreshold: number }
  db.close()
  assert.deepEqual(row, { messages: 2, gapThreshold: 7200 })
})

test('autoImportBatch forwards the matched merger scope into incremental deduplication', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  seedScopedBatchSession(root)
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })

  const results = await autoImportBatch(manager, [{ id: 'scoped-update', filePath: writeScopedBatchUpdate(root) }])

  assert.equal(results[0].status, 'success')
  assert.equal(results[0].status === 'success' && results[0].result.importMode, 'incremental')
  assert.equal(results[0].status === 'success' && results[0].result.newMessageCount, 1)
  assert.equal(results[0].status === 'success' && results[0].result.duplicateCount, 5)

  const db = manager.openRawSessionDatabase('scoped-target', { readonly: true })
  const rows = db.prepare('SELECT platform_message_id FROM message ORDER BY ts, id').all() as Array<{
    platform_message_id: string
  }>
  db.close()
  assert.equal(rows.length, 6)
  assert.equal(rows.at(-1)?.platform_message_id, '__chatlab_message_scope__0__message-5')
})

test('autoImportBatch rejects an external writer and cancels work that has not started', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const file = writeBatchChatFile(root, 'locked.json', 'locked', 'locked')
  const lockedResults = await withDataDirImportLock(manager.getUserDataDir(), () =>
    autoImportBatch(manager, [{ id: 'locked', filePath: file }])
  )
  assert.deepEqual(lockedResults, [{ id: 'locked', status: 'failed', error: IMPORT_IN_PROGRESS_ERROR_KEY }])

  const controller = new AbortController()
  const items = Array.from({ length: 5 }, (_, index) => ({
    id: String(index),
    filePath: writeBatchChatFile(root, `cancel-${index}.json`, `cancel-${index}`, `message-${index}`),
    sessionId: `cancel-${index}`,
  }))
  let completed = 0
  const cancelledResults = await autoImportBatch(manager, items, {
    concurrency: 1,
    signal: controller.signal,
    onItemComplete() {
      completed++
      if (completed === 1) controller.abort()
    },
  })

  assert.equal(cancelledResults[0].status, 'success')
  assert.deepEqual(
    cancelledResults.slice(1).map((result) => result.status),
    ['cancelled', 'cancelled', 'cancelled', 'cancelled']
  )
  assert.equal(manager.listSessionIds().length, 1)
})

test('direct and automatic appends preserve committed counts when the compatibility marker fails', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const sessionId = 'existing'
  assert.equal((await streamImport(manager, writeTempChatFile(root), { sessionId })).success, true)
  for (const [index, automatic] of [false, true].entries()) {
    // Session discovery can also check the marker. Inject failure only after the target commit.
    manager.raiseCurrentChatDbCompatibilityGate = () => {
      const db = manager.openRawSessionDatabase(sessionId, { readonly: true })
      try {
        if (db.prepare('SELECT 1 FROM message WHERE content = ?').get('new-' + index)) throw new Error('gate failure')
      } finally {
        db.close()
      }
    }
    const file = writeBatchChatFile(root, 'more.json', 'group-42', 'new-' + index)
    const result = automatic
      ? await autoImport(manager, file, { sessionId })
      : await incrementalImport(manager, sessionId, file)
    assert.equal(result.success, false)
    assert.equal(result.error, 'gate failure')
    assert.equal(result.newMessageCount, 1)
    assert.equal(result.batch?.writtenCount, 1)
    assert.equal(result.batch?.duplicateCount, 0)
    assert.equal(result.updates?.metaUpdated, true)
    assert.equal(result.failure?.state, 'committed')
    assert.equal(result.failure?.stage, 'compatibility')
    assert.equal(result.failure?.sessionId, sessionId)
    const db = manager.openRawSessionDatabase(sessionId, { readonly: true })
    try {
      assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM message').get(), { n: index + 2 })
    } finally {
      db.close()
    }
    await withDataDirImportLock(manager.getUserDataDir(), async () => {})
  }
})

test('a failed create only removes its own new session and reports a failed cleanup', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const file = writeTempChatFile(root)
  assert.equal((await streamImport(manager, file, { sessionId: 'original' })).success, true)
  t.after(() => manager.closeAll())
  manager.raiseCurrentChatDbCompatibilityGate = () => {
    if (fs.existsSync(manager.getDbPath('new-session'))) throw new Error('gate failure')
  }
  const collision = await streamImport(manager, file, { sessionId: 'original' })
  assert.equal(collision.success, false)
  const result = await autoImport(manager, file, { sessionId: 'new-session' })
  assert.equal(result.success, false)
  assert.equal(result.sessionId, undefined)
  assert.equal(result.failure?.state, 'removed')
  assert.equal(fs.existsSync(manager.getDbPath('new-session')), false)
  manager.deleteSessionDatabaseFiles = () => {
    throw new Error('file still open')
  }
  const failed = await streamImport(manager, file, { sessionId: 'new-session' })
  assert.equal(failed.success, false)
  assert.equal(failed.error, 'gate failure')
  assert.equal(failed.failure?.state, 'cleanup-failed')
  assert.equal(failed.failure?.cleanupError, 'file still open')
  assert.equal(fs.existsSync(manager.getDbPath('new-session')), true)
  const db = manager.openRawSessionDatabase('original', { readonly: true })
  try {
    assert.deepEqual(db.prepare('SELECT COUNT(*) AS n FROM message').get(), { n: 1 })
  } finally {
    db.close()
  }
  await withDataDirImportLock(manager.getUserDataDir(), async () => {})
})

test('autoImportBatch removes newly created sessions when the shared compatibility gate fails', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  manager.raiseCurrentChatDbCompatibilityGate = () => {
    throw new Error('compatibility gate unavailable')
  }
  const file = writeBatchChatFile(root, 'gate.json', 'gate', 'message')

  const second = writeBatchChatFile(root, 'next.json', 'gate', 'follow-up')
  const results = await autoImportBatch(manager, [
    { id: 'gate', filePath: file, sessionId: 'gate-session' },
    { id: 'next', filePath: second, sessionId: 'gate-session' },
  ])
  for (const item of results) {
    assert.equal(item.status, 'failed')
    if (item.status !== 'failed') continue
    assert.equal(item.error, 'compatibility gate unavailable')
    assert.equal(item.result?.failure?.state, 'removed')
    assert.equal(item.result?.sessionId, undefined)
  }
  assert.equal(fs.existsSync(path.join(root, 'data', 'databases', 'gate-session.db')), false)
})

test('analyzeAutoImport previews a new session without writing a database', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const chatFile = writeTempChatFile(root)

  const result = await analyzeAutoImport(manager, chatFile, { nativeBinding })

  assert.deepEqual(result, {
    success: true,
    importMode: 'created',
    createReason: 'no-match',
    totalMessageCount: 1,
    newMessageCount: 1,
    duplicateCount: 0,
    totalMemberCount: 1,
    meta: { name: 'Test Chat', platform: 'qq', type: 'group' },
  })
  assert.deepEqual(manager.listSessionIds(), [])
})

test('auto import keeps the selected JSONL occurrence policy in previews, creation and appends', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const file = path.join(root, 'images.jsonl')
  const header = {
    _type: 'header',
    chatlab: { version: '0.0.2', exportedAt: 1711468800 },
    meta: { name: 'Images', platform: 'qq', type: 'group' },
  }
  const image = {
    _type: 'message',
    sender: 'u1',
    accountName: 'Alice',
    timestamp: 1711468800,
    type: 1,
    content: '[图片]',
  }
  const options = { sessionId: 'images', preserveFallbackMultiplicity: true }
  for (const [copies, added] of [
    [2, 2],
    [3, 1],
    [3, 0],
  ]) {
    fs.writeFileSync(file, [header, ...Array(copies).fill(image)].map((row) => JSON.stringify(row)).join('\n'))
    const preview = await analyzeAutoImport(manager, file, options)
    const result = await autoImport(manager, file, options)
    assert.equal(preview.newMessageCount, added)
    assert.equal(result.newMessageCount, added)
    assert.equal(preview.duplicateCount, copies - added)
    assert.equal(result.duplicateCount, copies - added)
  }
})

test('only writing to a selected legacy session migrates it, previews and other imports leave it alone', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dbDir = path.join(root, 'data', 'databases')
  fs.mkdirSync(dbDir, { recursive: true })
  const dbPath = path.join(dbDir, 'legacy.db')
  const legacyDb = new Database(dbPath, { nativeBinding })
  legacyDb.exec(`
    CREATE TABLE meta (
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      type TEXT NOT NULL,
      imported_at INTEGER NOT NULL,
      schema_version INTEGER DEFAULT 4
    );
    INSERT INTO meta (name, platform, type, imported_at, schema_version)
    VALUES ('Legacy Chat', 'qq', 'group', 1000, 4);

    CREATE TABLE member (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      platform_id TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      nickname TEXT
    );

    CREATE TABLE message (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      type INTEGER NOT NULL,
      content TEXT
    );
  `)
  legacyDb.close()

  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const file = writeTempChatFile(root)
  const source = JSON.parse(fs.readFileSync(file, 'utf8'))
  source.messages = Array.from({ length: 5 }, (_, index) => ({ ...source.messages[0], timestamp: 1711468800 + index }))
  fs.writeFileSync(file, JSON.stringify(source))
  const result = await analyzeAutoImport(manager, file, { nativeBinding })

  assert.equal(result.success, true, result.error)
  const unchangedDb = new Database(dbPath, { readonly: true, nativeBinding })
  const schemaVersion = unchangedDb.prepare('SELECT schema_version FROM meta').pluck().get()
  const memberColumns = unchangedDb.pragma('table_info(member)') as Array<{ name: string }>
  unchangedDb.close()

  assert.equal(schemaVersion, 4)
  assert.equal(
    memberColumns.some((column) => column.name === 'account_name'),
    false
  )
  assert.equal(readDataDirCompatibilityMeta(path.join(root, 'data')), null)
  const created = await autoImport(manager, file)
  assert.equal(created.importMode, 'created', created.error)
  const untouched = manager.openRawSessionDatabase('legacy', { readonly: true })
  assert.deepEqual(untouched.prepare('SELECT schema_version FROM meta').get(), { schema_version: 4 })
  untouched.close()
  const target = manager.openRawSessionDatabase(created.sessionId!)
  target.exec('ALTER TABLE segment DROP COLUMN summary_message_count; UPDATE meta SET schema_version = 9')
  target.close()
  const append = await autoImport(manager, file, { sessionId: created.sessionId })
  assert.equal(append.success, true, append.error)
  assert.equal(append.duplicateCount, 5)
  const [batch] = await autoImportBatch(manager, [{ id: 'repeat', filePath: file }])
  assert.equal(batch.status, 'success')
  assert.equal(batch.status === 'success' && batch.result.sessionId, created.sessionId)
  const migrated = manager.openRawSessionDatabase(created.sessionId!, { readonly: true })
  assert.equal(migrated.prepare('SELECT summary_message_count FROM segment').all().length, 1)
  migrated.close()
})

test('autoImport reports the same exact-message deduplication on create and incremental paths', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const chatFile = writeTempDuplicateChatFile(root)

  const created = await autoImport(manager, chatFile, { nativeBinding })
  const incremental = await autoImport(manager, chatFile, { nativeBinding })

  assert.equal(created.success, true)
  assert.equal(created.newMessageCount, 1)
  assert.equal(created.duplicateCount, 1)
  assert.equal(incremental.success, true)
  assert.equal(incremental.newMessageCount, 0)
  assert.equal(incremental.duplicateCount, 2)

  const db = manager.openRawSessionDatabase(created.sessionId!, { readonly: true })
  const row = db.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }
  db.close()
  assert.equal(row.count, 1)
})

test('autoImport preserves same-second WeFlow message counts across overlapping exports', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const firstExport = writeWeFlowImageExport(root, 'weflow-first.json', 2)
  const overlappingExport = writeWeFlowImageExport(root, 'weflow-overlap.json', 3)

  const created = await autoImport(manager, firstExport, { nativeBinding })
  const incremental = await autoImport(manager, overlappingExport, { nativeBinding })
  const repeated = await autoImport(manager, overlappingExport, { nativeBinding })

  assert.equal(created.success, true)
  assert.equal(created.newMessageCount, 2)
  assert.equal(created.duplicateCount, 0)
  assert.equal(incremental.success, true)
  assert.equal(incremental.newMessageCount, 1)
  assert.equal(incremental.duplicateCount, 2)
  assert.equal(repeated.success, true)
  assert.equal(repeated.newMessageCount, 0)
  assert.equal(repeated.duplicateCount, 3)

  const db = manager.openRawSessionDatabase(created.sessionId!, { readonly: true })
  const row = db.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }
  db.close()
  assert.equal(row.count, 3)
})

test('autoImport uses an explicit id for create and then forces incremental import', async () => {
  const root = makeTempDir()
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const chatFile = writeTempChatFile(root)

  const created = await autoImport(manager, chatFile, { sessionId: 'explicit', nativeBinding })
  const incremental = await autoImport(manager, chatFile, { sessionId: 'explicit', nativeBinding })

  assert.equal(created.success, true)
  assert.equal(created.sessionId, 'explicit')
  assert.equal(created.importMode, 'created')
  assert.equal(incremental.success, true)
  assert.equal(incremental.sessionId, 'explicit')
  assert.equal(incremental.importMode, 'incremental')
  assert.equal(incremental.newMessageCount, 0)
  assert.equal(manager.listSessionIds().length, 1)
})

test('autoImport rejects a concurrent writer before opening a session database', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.mkdirSync(path.join(root, 'data', 'databases'), { recursive: true })
  const manager = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.25.1', kind: 'cli' },
  })
  const chatFile = writeTempChatFile(root)

  const result = await withDataDirImportLock(manager.getUserDataDir(), () => autoImport(manager, chatFile))

  assert.deepEqual(result, { success: false, error: IMPORT_IN_PROGRESS_ERROR_KEY })
  assert.equal(fs.readdirSync(path.join(root, 'data', 'databases')).length, 0)
})

test('append compatibility follows the target schema and a preview does not repair a missing marker', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const provider = createPathProvider(root)
  const manager = new DatabaseManager(provider, { nativeBinding, runtime: { kind: 'cli', version: '0.25.1' } })
  const file = writeTempChatFile(root)
  const db = manager.openRawSessionDatabase('existing', { create: true, initializeChatTables: true })
  db.prepare('INSERT INTO meta(name,platform,type,imported_at,schema_version) VALUES (?,?,?,?,?)').run(
    'Older',
    'qq',
    'group',
    1000,
    5
  )
  db.close()
  assert.equal((await incrementalImport(manager, 'existing', file)).newMessageCount, 1)
  assert.equal(readDataDirCompatibilityMeta(provider.getUserDataDir()), null)
  const existing = manager.openRawSessionDatabase('existing')
  existing.exec("UPDATE meta SET schema_version=10; UPDATE member SET account_name='Old name'")
  existing.close()
  const preview = await analyzeIncrementalImport(manager, 'existing', file)
  assert.equal(preview.duplicateCount, 1)
  const noop = await incrementalImport(manager, 'existing', file, { metaUpdateMode: 'none', memberUpdateMode: 'none' })
  assert.equal(noop.newMessageCount, 0)
  assert.equal(noop.success, true)
  assert.equal(readDataDirCompatibilityMeta(provider.getUserDataDir()), null)
  const updated = await incrementalImport(manager, 'existing', file, { metaUpdateMode: 'none' })
  assert.equal(updated.newMessageCount, 0)
  assert.equal(updated.updates?.membersUpdated, 1)
  assert.equal(readDataDirCompatibilityMeta(provider.getUserDataDir())?.minRuntimeVersion, '0.25.1')
})
