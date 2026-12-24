import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { DataSourceManager } from './data-source-manager'
import { createScheduler } from './scheduler'
import type { PullEngine } from './pull-engine'
import type { DataSource } from './types'

function createFixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatlab-sync-scheduler-'))
  t.after(() => {
    scheduler.stopAllTimers()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const dsManager = new DataSourceManager(root)
  const source = dsManager.add({ baseUrl: 'https://example.test', token: '', intervalMinutes: 1 })
  dsManager.addSessions(source.id, [{ name: 'Test chat', remoteSessionId: 'remote-1' }])
  const pulls: string[] = []
  const pullEngine = {
    async pullAllSessions(ds: DataSource) {
      pulls.push(ds.id)
    },
  } as PullEngine
  const scheduler = createScheduler({ dsManager, pullEngine })
  return { scheduler, file: path.join(root, 'data-sources.json'), dsManager, source, pulls, pullEngine }
}

test('manual or unavailable connectors never auto-run, including after a mode change or uninstall', (t) => {
  const { scheduler, dsManager, source, pulls, pullEngine } = createFixture(t)
  t.mock.timers.enable({ apis: ['setInterval'] })
  const local = dsManager.addConnector({ connectorId: 'example.sample', accountKey: 'owner', intervalMinutes: 1 })
  dsManager.addSessions(local.id, [{ name: 'Test chat', remoteSessionId: 'group' }])
  let installed = true
  pullEngine.isConnectorAvailable = () => installed
  scheduler.start()
  assert.deepEqual(pulls, [source.id])
  dsManager.update(local.id, { syncMode: 'scheduled' })
  scheduler.reloadTimer(local.id)
  t.mock.timers.tick(60_000)
  assert.deepEqual(pulls, [source.id, local.id, source.id, local.id])
  installed = false
  t.mock.timers.tick(60_000)
  installed = true
  dsManager.update(local.id, { syncMode: 'manual' })
  scheduler.reloadTimer(local.id)
  t.mock.timers.tick(60_000)
  assert.deepEqual(pulls.slice(4), [source.id, source.id])
})

test('corrupt config pauses scheduler initialization without blocking the host and can be retried after repair', (t) => {
  const { file, scheduler, source, pulls } = createFixture(t)
  const original = fs.readFileSync(file, 'utf-8')
  fs.writeFileSync(file, '[')
  assert.doesNotThrow(() => scheduler.start())
  assert.deepEqual(pulls, [])
  assert.equal(fs.readFileSync(file, 'utf-8'), '[')

  fs.writeFileSync(file, original)
  scheduler.start()
  assert.deepEqual(pulls, [source.id])
})

test('a scheduled read failure stops that timer without an uncaught exception or further pulls', (t) => {
  const { file, scheduler, source, pulls } = createFixture(t)
  t.mock.timers.enable({ apis: ['setInterval'] })
  scheduler.start()
  assert.deepEqual(pulls, [source.id])
  const original = fs.readFileSync(file, 'utf-8')
  fs.writeFileSync(file, '[')
  assert.doesNotThrow(() => t.mock.timers.tick(60_000))
  assert.deepEqual(pulls, [source.id])

  fs.writeFileSync(file, original)
  t.mock.timers.tick(60_000)
  assert.deepEqual(pulls, [source.id])
  scheduler.reloadTimer(source.id, true)
  t.mock.timers.tick(60_000)
  assert.deepEqual(pulls, [source.id, source.id])
})

test('late startup and subscription callbacks cannot resume a stopped host', (t) => {
  const { scheduler, source, pulls, dsManager, pullEngine } = createFixture(t)
  t.mock.timers.enable({ apis: ['setInterval'] })
  scheduler.start()
  scheduler.stopAllTimers()
  const next = createScheduler({ dsManager, pullEngine })
  next.start()
  scheduler.reloadTimer(source.id)
  scheduler.start()
  t.mock.timers.tick(60000)
  next.stopAllTimers()
  assert.deepEqual(pulls, [source.id, source.id, source.id])
})
