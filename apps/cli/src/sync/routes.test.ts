import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  createDatabaseManagerAdapter,
  DatabaseManager,
  NodePathProvider,
  PreferencesManager,
  withDataDirImportLock,
} from '@openchatlab/node-runtime'
import { DataSourceManager, PullEngine } from '@openchatlab/sync'
import { registerAutomationRoutes, type AutomationRouteContext } from '@openchatlab/http-routes'
import { createApiServer } from '@openchatlab/http-routes/server'

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-sync-routes-'))
}

async function createFixture(t: TestContext, beforeDeleteSession?: (id: string) => Promise<void>) {
  const settingsDir = makeTempDir()
  const dsManager = new DataSourceManager(settingsDir)
  const ds = dsManager.add({
    baseUrl: 'http://example.com',
    token: 'token',
    intervalMinutes: 60,
  })
  const [session] = dsManager.addSessions(ds.id, [{ name: 'First chat', remoteSessionId: 'remote-1' }])
  dsManager.updateSession(ds.id, session.id, { targetSessionId: 'local-1' })

  const reloads: Array<[string, boolean | undefined]> = []
  const pathProvider = new NodePathProvider(settingsDir)
  pathProvider.getCacheDir = () => path.join(settingsDir, 'cache')
  pathProvider.getSystemDir = () => settingsDir
  const preferences = new PreferencesManager(settingsDir)
  const manager = new DatabaseManager(pathProvider, { allowMissingRuntimeForTests: true })
  const sessionAdapter = createDatabaseManagerAdapter(manager)
  const primary = manager.getDbPath('local-1')
  const cache = path.join(pathProvider.getCacheDir(), 'local-1.cache.json')
  fs.mkdirSync(path.dirname(primary))
  fs.mkdirSync(path.dirname(cache))
  fs.writeFileSync(primary, 'original')
  fs.writeFileSync(cache, '{}')
  preferences.save({ ownerExcludedSessionIds: ['local-1', 'other'] })
  const app = createApiServer()
  t.after(async () => {
    await app.close()
    manager.closeAll()
    fs.rmSync(settingsDir, { recursive: true, force: true })
  })
  const pullEngine: AutomationRouteContext['pullEngine'] = {
    isConnectorAvailable: () => false,
    withPullsStopped: async (_id, _session, remove) => remove(),
    cancelConnectorPulls: async () => 0,
    triggerAddedSessions: async () => {},
    triggerPull: async () => ({ success: true, newMessageCount: 0 }),
    triggerPullAll: async () => ({ success: true, newMessageCount: 0 }),
    getProgress: () => [],
  }
  registerAutomationRoutes(app, {
    sessionAdapter,
    pathProvider,
    preferencesManager: preferences,
    beforeDeleteSession,
    automation: {
      dsManager,
      pullEngine,
      serverInfo: { port: 5200, host: '127.0.0.1', token: 'api-token' },
      reloadTimer: (id, skip) => reloads.push([id, skip]),
    },
  })
  await app.ready()
  const remove = (deleteData = true) =>
    app.inject({
      method: 'DELETE',
      url: `/_web/automation/data-sources/${ds.id}/sessions/${session.id}?deleteData=${deleteData}`,
    })
  return {
    app,
    dsManager,
    ds,
    session,
    remove,
    pullEngine,
    primary,
    cache,
    settingsDir,
    manager,
    sessionAdapter,
    preferences,
    reloads,
    file: path.join(settingsDir, 'data-sources.json'),
  }
}

test('DELETE import session deletes imported local session when deleteData=true', async (t) => {
  const { app, dsManager, ds, session, primary, cache, preferences, reloads } = await createFixture(t)
  const resp = await app.inject({
    method: 'DELETE',
    url: `/_web/automation/data-sources/${ds.id}/sessions/${session.id}?deleteData=true`,
  })

  assert.equal(resp.statusCode, 200)
  assert.equal(fs.existsSync(primary), false)
  assert.equal(fs.existsSync(cache), false)
  assert.deepEqual(preferences.load().ownerExcludedSessionIds, ['other'])
  assert.deepEqual(reloads, [[ds.id, true]])
  assert.equal(dsManager.get(ds.id)?.sessions.length, 0)
})

test('corrupt data source config returns an error instead of an empty list or a successful replacement', async (t) => {
  const { app, file } = await createFixture(t)
  const broken = '[{"token":"private-test-token"} INVALID]'
  fs.writeFileSync(file, broken)
  const list = await app.inject({ method: 'GET', url: '/_web/automation/data-sources' })
  assert.equal(list.statusCode, 500)
  assert.equal(list.json().success, false)
  assert.ok(!list.body.includes('private-test-token'))
  const add = await app.inject({
    method: 'POST',
    url: '/_web/automation/data-sources',
    payload: { baseUrl: 'https://another.test', token: '', intervalMinutes: 60 },
  })
  assert.equal(add.statusCode, 500)
  assert.equal(fs.readFileSync(file, 'utf-8'), broken)
})

test('failed config persistence cannot report success or delete an imported local chat', async (t) => {
  const { app, file, ds, session, primary } = await createFixture(t)
  const original = fs.readFileSync(file, 'utf-8')
  const renameSync = fs.renameSync
  t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === file) throw Object.assign(new Error('Replacement denied'), { code: 'EPERM' })
    return renameSync(from, to)
  })
  const update = await app.inject({
    method: 'PATCH',
    url: `/_web/automation/data-sources/${ds.id}`,
    payload: { name: 'Must not be saved' },
  })
  assert.equal(update.statusCode, 500)
  assert.equal(update.json().success, false)
  const remove = await app.inject({
    method: 'DELETE',
    url: `/_web/automation/data-sources/${ds.id}/sessions/${session.id}?deleteData=true`,
  })
  assert.equal(remove.statusCode, 500)
  assert.equal(fs.readFileSync(primary, 'utf8'), 'original')
  assert.equal(fs.readFileSync(file, 'utf-8'), original)
})

test('an import, a targeted analysis and handle release failures leave the subscription retryable', async (t) => {
  let fail = true
  const { manager, settingsDir, remove, primary, dsManager, ds, reloads } = await createFixture(t, async (id) => {
    assert.throws(() => manager.open(id), { statusCode: 409 })
    assert.equal(manager.open('unrelated'), null)
    if (fail) throw new Error('Failed to release database')
  })
  await withDataDirImportLock(settingsDir, async () => {
    assert.equal((await remove()).statusCode, 409)
  })
  const job = Promise.withResolvers<void>()
  manager.trackAnalysis(job.promise, () => 'local-1')
  assert.equal((await remove()).statusCode, 409)
  job.resolve()
  assert.equal((await remove()).statusCode, 500)
  assert.equal(manager.isSessionDeleting('local-1'), false)
  assert.equal(dsManager.get(ds.id)?.sessions.length, 1)
  assert.equal(fs.readFileSync(primary, 'utf8'), 'original')
  assert.deepEqual(reloads, [])
  fail = false
  assert.equal((await remove()).statusCode, 200)
  assert.equal(fs.existsSync(primary), false)
  assert.equal((await remove()).statusCode, 404)
})

test('a changed binding during async release cannot authorize deletion of either database', async (t) => {
  const { dsManager, ds, session, remove, primary } = await createFixture(t, async () => {
    dsManager.updateSession(ds.id, session.id, { targetSessionId: 'different' })
  })
  assert.equal((await remove()).statusCode, 409)
  assert.equal(dsManager.get(ds.id)?.sessions[0].targetSessionId, 'different')
  assert.equal(fs.readFileSync(primary, 'utf8'), 'original')
})

test('failed primary unlink preserves the exact subscription and concurrent settings', async (t) => {
  const { dsManager, ds, session, remove, sessionAdapter, primary, cache, preferences, reloads } =
    await createFixture(t)
  const original = dsManager.updateSession(ds.id, session.id, {
    lastPullAt: 123,
    cursor: 'offset',
    lastStatus: 'success',
  })
  sessionAdapter.deleteSessionFile = () => {
    dsManager.update(ds.id, { intervalMinutes: 10 })
    throw new Error('Primary database in use')
  }
  const response = await remove()
  assert.equal(response.statusCode, 500)
  assert.ok(!response.json().partial)
  assert.deepEqual(dsManager.get(ds.id)?.sessions, [original])
  assert.equal(dsManager.get(ds.id)?.intervalMinutes, 10)
  assert.deepEqual(preferences.load().ownerExcludedSessionIds, ['local-1', 'other'])
  assert.equal(fs.readFileSync(primary, 'utf8'), 'original')
  assert.equal(fs.existsSync(cache), true)
  assert.deepEqual(reloads, [[ds.id, true]])
})

for (const change of ['source removed', 'identity changed', 'resubscribed'] as const) {
  test(`partial deletion never overwrites newer configuration when ${change}`, async (t) => {
    const { dsManager, ds, session, remove, sessionAdapter, reloads } = await createFixture(t)
    sessionAdapter.deleteSessionFile = () => {
      if (change === 'source removed') dsManager.delete(ds.id)
      if (change === 'identity changed') dsManager.update(ds.id, { baseUrl: 'https://another.test' })
      if (change === 'resubscribed')
        dsManager.addSessions(ds.id, [{ name: 'New', remoteSessionId: session.remoteSessionId }])
      throw new Error('Cleanup failed')
    }
    const response = await remove()
    assert.equal(response.statusCode, 500)
    assert.equal(response.json().partial, true)
    const current = dsManager.get(ds.id)
    assert.ok(!current?.sessions.some((item) => item.id === session.id))
    if (change === 'resubscribed') assert.equal(current?.sessions[0].name, 'New')
    if (change === 'source removed') assert.equal(current, null)
    assert.deepEqual(reloads, [[ds.id, true]])
  })
}

for (const scenario of ['keep data', 'never bound', 'already missing'] as const) {
  test(`unsubscribe with ${scenario} removes only authorized data`, async (t) => {
    const { dsManager, ds, session, primary, remove, preferences } = await createFixture(t)
    if (scenario === 'never bound') dsManager.updateSession(ds.id, session.id, { targetSessionId: '' })
    if (scenario === 'already missing') fs.unlinkSync(primary)
    assert.equal((await remove(scenario !== 'keep data')).statusCode, 200)
    assert.deepEqual(dsManager.get(ds.id)?.sessions, [])
    assert.equal(fs.existsSync(primary), scenario !== 'already missing')
    assert.deepEqual(
      preferences.load().ownerExcludedSessionIds,
      scenario === 'already missing' ? ['other'] : ['local-1', 'other']
    )
  })
}

test('HTTP unsubscribe stops a real fetch before removing the binding and does not start another subscription', async (t) => {
  const { dsManager, ds, session, primary, remove, pullEngine, settingsDir } = await createFixture(t)
  const [other] = dsManager.addSessions(ds.id, [{ name: 'Other', remoteSessionId: 'other' }])
  const started = Promise.withResolvers<void>()
  const temp = path.join(settingsDir, 'page.json')
  let writes = 0
  const engine = new PullEngine({
    dsManager,
    fetcher: {
      async fetchToTempFile(_url, _token, _id, _params, signal) {
        started.resolve()
        await new Promise<void>((resolve) => signal!.addEventListener('abort', () => resolve(), { once: true }))
        fs.writeFileSync(temp, JSON.stringify({ messages: [{ timestamp: 1 }] }))
        return temp
      },
    },
    importer: {
      sessionExists: () => true,
      async importFile() {
        writes++
        return { success: true, newMessageCount: 1 }
      },
    },
    notifier: { onSessionListChanged: () => {}, onPullResult: () => {} },
  })
  pullEngine.withPullsStopped = engine.withPullsStopped.bind(engine)
  const pulling = engine.triggerPull(ds.id, session.id)
  await started.promise
  assert.equal((await remove()).statusCode, 200)
  await pulling
  assert.equal(fs.existsSync(temp), false)
  assert.equal(fs.existsSync(primary), false)
  assert.equal(writes, 0)
  assert.deepEqual(dsManager.get(ds.id)?.sessions, [other])
})

test('cleanup failure after successful primary deletion reports partial removal and never restores pulls', async (t) => {
  const { cache, primary, remove, dsManager, ds, preferences } = await createFixture(t)
  fs.unlinkSync(cache)
  fs.mkdirSync(cache)
  const result = await remove()
  assert.equal(result.statusCode, 500)
  assert.equal(result.json().partial, true)
  assert.equal(fs.existsSync(primary), false)
  assert.deepEqual(dsManager.get(ds.id)?.sessions, [])
  assert.deepEqual(preferences.load().ownerExcludedSessionIds, ['other'])
})
