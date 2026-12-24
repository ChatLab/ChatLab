import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createApiServer } from '@openchatlab/http-routes/server'
import multipart from '@fastify/multipart'
import { writeZipFixture } from '../../../../packages/node-runtime/src/import/archive/test-utils'
import { initSync, cleanupSync } from './index'
import type { PathProvider } from '@openchatlab/core'
import { DataSourceManager, PullEngine } from '@openchatlab/sync'
import {
  ConnectorRegistry,
  ConnectorSyncProvider,
  DatabaseManager,
  DataDirCompatibilityError,
  IMPORT_IN_PROGRESS_ERROR_KEY,
  raiseDataDirMinRuntimeVersion,
  withDataDirImportLock,
} from '@openchatlab/node-runtime'
import { streamImport } from '../import/stream-import'
import { DirectImporter, NodeFetcher, NoopNotifier } from './adapters'

const nativeBinding = path.resolve('apps/cli/native/better_sqlite3.node')

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-cli-sync-'))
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

test('only confirmed local packages can connect, and only chosen subscriptions persist with private credentials', async (t) => {
  const root = makeTempDir()
  const provider = createPathProvider(root)
  const db = new DatabaseManager(provider, { nativeBinding, runtime: { kind: 'cli', version: '0.37.9' } })
  const app = createApiServer()
  t.after(async () => {
    await cleanupSync()
    await app.close()
    db.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  await app.register(multipart)
  initSync(app, db, provider, { port: 3110, host: '127.0.0.1', token: '' })
  const base = '/_web/connectors'
  const archive = path.join(root, 'demo.clb-plugin')
  const sample = 'tests/fixtures/connectors/sample/'
  const manifest = JSON.parse(fs.readFileSync(sample + 'manifest.json', 'utf8'))
  manifest.capabilities = { setup: true, preflight: true }
  manifest.configSchema = {
    fields: [
      {
        key: 'accountKey',
        type: 'select',
        label: { 'en-US': 'Account' },
        dynamicOptionsKey: 'accounts',
        required: true,
      },
    ],
  }
  writeZipFixture(archive, [
    { name: 'manifest.json', content: JSON.stringify(manifest) },
    { name: 'entry.mjs', content: fs.readFileSync(sample + 'entry.mjs') },
  ])
  const body = new FormData()
  body.append('package', new Blob([fs.readFileSync(archive)]), 'demo.clb-plugin')
  const response = new Response(body)
  const payload = Buffer.from(await response.arrayBuffer())
  const upload = (suffix: string, remoteAddress = '127.0.0.1') =>
    app.inject({
      method: 'POST',
      url: base + suffix,
      headers: { 'content-type': response.headers.get('content-type')!, 'x-chatlab-connector': '1' },
      remoteAddress,
      payload,
    })
  const list = async () => (await app.inject({ method: 'GET', url: base })).json().connectors
  assert.equal((await upload('/preview', '192.0.2.9')).statusCode, 403)
  const preview = await upload('/preview')
  assert.equal(preview.statusCode, 200, preview.body)
  assert.deepEqual(await list(), [])
  assert.equal((await upload('/install')).statusCode, 400)
  assert.notEqual((await upload('/install?checksum=wrong')).statusCode, 200)
  assert.deepEqual(await list(), [])
  const installed = await upload('/install?checksum=' + preview.json().checksum)
  assert.equal(installed.statusCode, 200, installed.body)
  assert.equal((await list())[0].id, manifest.id)
  const url = base + '/' + manifest.id
  const secret = 'synthetic-verification-code'
  const post = async (action: string, data: Record<string, unknown>, status = 200) => {
    const result = await app.inject({ method: 'POST', url: url + '/' + action, payload: data })
    assert.equal(result.statusCode, status, result.body)
    assert.ok(!result.body.includes(secret))
    return result.json()
  }
  const sources = async () =>
    (await app.inject({ method: 'GET', url: '/_web/automation/data-sources?kind=connector' })).json()
  await post('start', {}, 403)
  const discarded = await post('start', { allowRun: true })
  await post('cancel', { flowId: discarded.flowId })
  assert.deepEqual(await sources(), [])
  for (const mode of ['once', 'manual']) {
    const start = await post('start', { allowRun: true })
    assert.equal(start.fields[0].options[0].value, 'work')
    const flowId = start.flowId
    const step = await post('step', { flowId, input: { accountKey: 'work' } })
    assert.equal(step.status, 'form')
    const ready = await post('step', { flowId, input: { code: secret } })
    assert.equal(ready.status, 'done')
    const found = await post('sessions', { flowId })
    assert.deepEqual(
      found.sessions.map((s: { id: string }) => s.id),
      ['one', 'group']
    )
    await post('connect', { flowId, mode, ids: [] }, 400)
    await post('connect', { flowId, mode, ids: ['not-listed'] }, 400)
    if (mode === 'once') {
      const busy = await withDataDirImportLock(db.getUserDataDir(), () =>
        post('connect', { flowId, mode, ids: ['group'] })
      )
      assert.equal(busy.success, false)
      assert.deepEqual(await sources(), [])
    }
    const result = await post('connect', { flowId, mode, ids: ['group'] })
    if (mode === 'once') {
      assert.equal(result.success, true)
      assert.deepEqual(await sources(), [])
    }
  }
  let [ds] = await sources()
  for (let i = 0; i < 200 && !ds.sessions[0].cursor; i++) {
    await delay(25)
    ;[ds] = await sources()
  }
  assert.equal(ds.sessions.length, 1)
  assert.equal(ds.sessions[0].cursor, 'first')
  assert.equal(ds.sessions[0].lastNewMessages, 0)
  assert.ok(!JSON.stringify(ds).includes(secret))
  const states = await app.inject({ method: 'GET', url: '/_web/automation/data-sources?kind=all' })
  assert.equal(states.json()[0].sessions[0].targetSessionId, ds.sessions[0].targetSessionId)
  assert.ok(!states.body.includes(secret))
  const file = path.join(provider.getSettingsDir(), 'connector-secrets.json')
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const sync = '/_web/automation/data-sources/' + ds.id
  assert.equal((await app.inject({ method: 'POST', url: sync + '/pull-all' })).json().success, true)
  const target = ds.sessions[0].targetSessionId
  assert.equal(db.open(target)!.prepare('SELECT COUNT(*) AS n FROM message').get()?.n, 5)
  const restored = new ConnectorSyncProvider(root, { platform: 'desktop', appVersion: '0.37.9', locale: 'en-US' })
  const chats = await restored.sessions(manifest.id, ds, { keyword: 'group' })
  assert.deepEqual(
    chats.sessions.map((item) => item.id),
    ['group']
  )
  // Final shutdown waits for the once route, including a retryable failure, and
  // removes only its temporary workspace. Existing credentials must still work.
  const { flowId } = await restored.start(manifest.id)
  await restored.advance(manifest.id, flowId, { accountKey: 'work' })
  await restored.advance(manifest.id, flowId, { code: secret })
  await restored.sessions(manifest.id, flowId, { keyword: 'group' })
  restored.connect(manifest.id, flowId, ['group'], true, () => undefined)
  const work = path.join(root, 'plugins-data', manifest.id, flowId)
  fs.mkdirSync(work, { recursive: true })
  let done = false
  const stopping = restored.stopSetup().then(() => {
    done = true
  })
  await delay(0)
  assert.equal(done, false)
  assert.ok(fs.existsSync(work))
  await restored.finishOnce(manifest.id, flowId, false)
  await stopping
  assert.equal(fs.existsSync(work), false)
  assert.ok(fs.readFileSync(file, 'utf8').includes(secret))

  assert.equal((await app.inject({ method: 'DELETE', url })).statusCode, 200)
  assert.deepEqual(await list(), [])
  assert.equal((await sources())[0].sessions[0].targetSessionId, target)
  // A different package with the same public ID must not inherit this account's credentials.
  const replacement = await restored.registry.preview(sample)
  await restored.registry.install(sample, replacement.checksum)
  assert.equal((await post('sessions', { sourceId: ds.id }, 400)).error, 'PACKAGE_CHANGED')
  assert.equal((await app.inject({ method: 'POST', url: sync + '/pull-all' })).json().error, 'PACKAGE_CHANGED')
  assert.equal((await sources())[0].sessions[0].cursor, 'second')
  assert.equal((await app.inject({ method: 'DELETE', url: sync })).statusCode, 200)
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret))
  assert.ok(fs.existsSync(db.getDbPath(target)))
})

test('installed connectors sync into isolated databases, resume after a locked write and replay without duplicates', async (t) => {
  const root = makeTempDir()
  const pathProvider = createPathProvider(root)
  const host = { platform: 'cli-web', appVersion: '0.37.9', locale: 'en-US' } as const
  const db = new DatabaseManager(pathProvider, { nativeBinding, runtime: { kind: 'cli', version: host.appVersion } })
  t.after(() => {
    db.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const registry = new ConnectorRegistry(root, host.appVersion)
  const sample = path.resolve('tests/fixtures/connectors/sample')
  const { id: connectorId, checksum } = await registry.preview(sample)
  await registry.install(sample, checksum)
  const dsManager = new DataSourceManager(pathProvider.getSettingsDir())
  const engine = () =>
    new PullEngine({
      dsManager,
      fetcher: new NodeFetcher(),
      importer: new DirectImporter(db),
      notifier: new NoopNotifier(),
      connector: new ConnectorSyncProvider(root, host),
    })
  function subscribe(accountKey: string) {
    const source = dsManager.addConnector({ connectorId, accountKey, intervalMinutes: 1 })
    const [session] = dsManager.addSessions(source.id, [{ name: 'Group', remoteSessionId: 'group' }])
    return {
      source,
      session,
      read: () => dsManager.get(source.id)!.sessions[0],
      pull: () => engine().triggerPull(source.id, session.id),
    }
  }
  const first = subscribe('personal')
  assert.equal((await first.pull()).success, true)
  const initial = first.read()
  assert.equal(initial.lastNewMessages, 3)
  assert.equal(initial.cursor, 'first')
  assert.match(initial.targetSessionId, /^conn_[a-f0-9]{12}$/)
  const busy = await withDataDirImportLock(db.getUserDataDir(), first.pull)
  assert.equal(busy.success, false)
  assert.equal(first.read().cursor, 'first')
  assert.equal(first.read().lastPullAt, initial.lastPullAt)
  assert.equal((await first.pull()).success, true)
  assert.equal(first.read().lastNewMessages, 2)
  assert.equal(first.read().cursor, 'second')
  const empty = await withDataDirImportLock(db.getUserDataDir(), first.pull)
  assert.equal(empty.success, true)
  assert.equal(first.read().lastNewMessages, 0)
  const other = subscribe('work')
  assert.equal((await other.pull()).success, true)
  assert.notEqual(other.read().targetSessionId, initial.targetSessionId)
  assert.equal(other.read().cursor, 'first')
  dsManager.delete(first.source.id)
  const again = subscribe('personal')
  assert.equal((await again.pull()).success, true)
  assert.equal(again.read().targetSessionId, initial.targetSessionId)
  assert.equal(again.read().lastNewMessages, 0)
  const rows = db.open(initial.targetSessionId)!.prepare('SELECT content FROM message ORDER BY id').all()
  assert.deepEqual(
    rows.map((row) => row.content),
    [1, 2, 3, 4, 5].map((index) => 'Sample ' + index)
  )
  db.deleteSessionDatabaseFiles(initial.targetSessionId)
  assert.equal((await again.pull()).success, true)
  assert.equal(again.read().lastNewMessages, 3)
  assert.equal(again.read().cursor, 'first')
  await registry.uninstall(connectorId)
  assert.equal((await again.pull()).success, false)
  assert.equal(again.read().cursor, 'first')
  assert.ok(fs.existsSync(db.getDbPath(initial.targetSessionId)))
})

test(
  'automation requires explicit approval, keeps HTTP subscriptions separate and cancels an active connector',
  { timeout: 15000 },
  async (t) => {
    const root = makeTempDir()
    const provider = createPathProvider(root)
    const db = new DatabaseManager(provider, { nativeBinding, runtime: { kind: 'cli', version: '0.37.9' } })
    const app = createApiServer()
    t.after(async () => {
      await cleanupSync()
      await app.close()
      db.closeAll()
      fs.rmSync(root, { recursive: true, force: true })
    })
    const registry = new ConnectorRegistry(root, '0.37.9')
    const dir = path.join(root, 'local')
    fs.mkdirSync(dir)
    const manifest = JSON.parse(fs.readFileSync('tests/fixtures/connectors/sample/manifest.json', 'utf8'))
    manifest.runtime.args = ['cancel']
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
    fs.copyFileSync('tests/fixtures/connectors/fault.mjs', path.join(dir, 'entry.mjs'))
    const { id: connectorId, checksum } = await registry.preview(dir)
    await registry.install(dir, checksum)
    initSync(app, db, provider, { port: 3110, host: '127.0.0.1', token: '' })
    const url = '/_web/automation/data-sources'
    const source = { connectorId, accountKey: 'one', name: 'Sample', intervalMinutes: 1 }
    const denied = await app.inject({ method: 'POST', url, payload: source })
    assert.equal(denied.statusCode, 403)
    const added = await app.inject({ method: 'POST', url, payload: { ...source, allowRun: true } })
    assert.equal(added.statusCode, 200)
    const { id, syncMode } = added.json()
    assert.equal(syncMode, 'manual')
    assert.deepEqual((await app.inject({ method: 'GET', url })).json(), [])
    const local = async () => (await app.inject({ method: 'GET', url: url + '?kind=connector' })).json()[0]
    assert.equal((await local()).id, id)
    const sessions = await app.inject({
      method: 'POST',
      url: url + '/' + id + '/sessions',
      payload: {
        sessions: [
          { name: 'Group', remoteSessionId: 'group' },
          { name: 'Private', remoteSessionId: 'one' },
        ],
      },
    })
    const [session] = sessions.json()
    const state = path.join(root, 'plugins-data', connectorId, id, 'state')
    for (let i = 0; i < 200 && !fs.existsSync(path.join(state, 'output')); i++) await delay(25)
    const pid = Number(fs.readFileSync(path.join(state, 'pid'), 'utf8'))
    const progress = async () => (await app.inject({ method: 'GET', url: '/_web/automation/sync-progress' })).json()
    const active = await progress()
    assert.deepEqual(
      active.map((item: { sessionId: string }) => item.sessionId),
      [session.id]
    )
    assert.equal(active[0].sourceId, id)
    const stopped = await app.inject({
      method: 'POST',
      url: url + '/' + id + '/cancel',
      payload: {},
    })
    assert.equal(stopped.statusCode, 200)
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    assert.ok(fs.existsSync(path.join(state, 'cancelled')))
    assert.ok((await progress()).every((item: { done: boolean }) => item.done))
    const [saved] = (await local()).sessions
    assert.equal(saved.cursor, undefined)
    assert.equal(saved.lastPullAt, 0)
    assert.equal(saved.targetSessionId, '')
  }
)

test('connector snapshots retain repeated ID-less messages but replay only new occurrences', async (t) => {
  const root = makeTempDir()
  const db = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.37.9', kind: 'cli' },
  })
  t.after(() => {
    db.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const file = path.join(root, 'overlap.jsonl')
  const importer = new DirectImporter(db)
  const snapshot = (count: number) => {
    const rows = [
      {
        _type: 'header',
        chatlab: { version: '0.0.2', exportedAt: 1700000010 },
        meta: { name: 'Test', platform: 'sample', type: 'private' },
      },
      { _type: 'member', platformId: 'peer', accountName: 'Alex' },
      ...Array(count).fill({
        _type: 'message',
        sender: 'peer',
        accountName: 'Alex',
        timestamp: 1700000000,
        type: 1,
        content: '[Image]',
      }),
    ]
    fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n')
  }
  const options = { preserveFallbackMultiplicity: true }
  snapshot(2)
  assert.equal((await importer.importFile(file, undefined, 'regular')).newMessageCount, 1)
  assert.equal((await importer.importFile(file, undefined, 'connector', options)).newMessageCount, 2)
  snapshot(3)
  assert.equal((await importer.importFile(file, 'regular', 'regular')).newMessageCount, 0)
  assert.equal((await importer.importFile(file, 'connector', 'connector', options)).newMessageCount, 1)
  assert.equal((await importer.importFile(file, 'connector', 'connector', options)).newMessageCount, 0)
  assert.equal(db.open('connector')!.prepare('SELECT id FROM message').all().length, 3)

  snapshot(4)
  db.raiseCurrentChatDbCompatibilityGate = () => {
    throw new Error('marker unavailable')
  }
  const failed = await importer.importFile(file, 'connector', 'connector', options)
  assert.equal(failed.success, false)
  assert.equal(failed.newMessageCount, 1)
  assert.ok(!failed.needFullResync)
  const retained = db.openRawSessionDatabase('connector', { readonly: true })
  assert.equal(retained.prepare('SELECT id FROM message').all().length, 4)
  retained.close()
})

test('an unreadable database is not treated as a deleted chat or replaced by a partial sync', async (t) => {
  const root = makeTempDir()
  const db = new DatabaseManager(createPathProvider(root), {
    nativeBinding,
    runtime: { version: '0.37.9', kind: 'cli' },
  })
  t.after(() => {
    db.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const file = db.getDbPath('existing')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'preserve this file')
  const importer = new DirectImporter(db)
  await assert.rejects(importer.importFile('unused', 'existing', 'existing'))
  assert.equal(fs.readFileSync(file, 'utf8'), 'preserve this file')
})

test('DirectImporter.sessionExists preserves session DBs when compatibility gate blocks access', () => {
  const root = makeTempDir()
  const pathProvider = createPathProvider(root)
  const dbDir = pathProvider.getDatabaseDir()
  fs.mkdirSync(dbDir, { recursive: true })
  const dbPath = path.join(dbDir, 'blocked.db')
  fs.writeFileSync(dbPath, 'sqlite content is not opened before the compatibility check', 'utf-8')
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
  const importer = new DirectImporter(manager)

  assert.throws(
    () => importer.sessionExists('blocked'),
    (error) => error instanceof DataDirCompatibilityError && error.code === 'DATA_DIR_REQUIRES_NEWER_RUNTIME'
  )
  assert.equal(fs.existsSync(dbPath), true)
})

test('DirectImporter marks an incremental import lock conflict as retryable', async (t) => {
  const root = makeTempDir()
  const pathProvider = createPathProvider(root)
  const manager = new DatabaseManager(pathProvider, {
    nativeBinding,
    runtime: { version: '0.30.2', kind: 'cli' },
  })
  t.after(() => {
    manager.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })

  const chatFile = path.join(root, 'chatlab.json')
  fs.writeFileSync(
    chatFile,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test Session', platform: 'instagram', type: 'private', ownerId: 'u1' },
      members: [{ platformId: 'u1', accountName: 'Alice' }],
      messages: [{ sender: 'u1', accountName: 'Alice', timestamp: 101, type: 0, content: 'hi' }],
    }),
    'utf-8'
  )

  const seeded = await streamImport(manager, chatFile, { sessionId: 'local_session' })
  assert.equal(seeded.success, true)

  const importer = new DirectImporter(manager)
  const result = await withDataDirImportLock(manager.getUserDataDir(), () =>
    importer.importFile(chatFile, 'local_session', 'external_session')
  )

  assert.equal(result.success, false)
  assert.equal(result.error, IMPORT_IN_PROGRESS_ERROR_KEY)
  assert.equal(result.retryable, true)
})
