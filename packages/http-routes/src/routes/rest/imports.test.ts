import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import type { PathProvider } from '@openchatlab/core'
import {
  CACHE_KEY_MEMBERS,
  createDatabaseManagerAdapter,
  DatabaseManager,
  getCache,
  type MembersCache,
} from '@openchatlab/node-runtime'
import { registerSessionRoutes } from '../web/sessions'
import { registerImportRoutes } from './imports'

type ImportRouteContext = Parameters<typeof registerImportRoutes>[1]

const nativeBinding = path.resolve('apps/cli/native/better_sqlite3.node')

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-import-route-'))
}

function createContext(rootDir: string): ImportRouteContext & { pathProvider: PathProvider } {
  const pathProvider: PathProvider = {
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
  const dbManager = new DatabaseManager(pathProvider, { nativeBinding, allowMissingRuntimeForTests: true })

  return { dbManager, pathProvider }
}

function createPayload(content: string) {
  return {
    chatlab: { version: '0.0.2', exportedAt: 1780330900 },
    meta: { name: 'Route Import', platform: 'wechat', type: 'private' },
    members: [{ platformId: 'wxid_alice', accountName: 'Alice' }],
    messages: [
      {
        platformMessageId: `msg-${content}`,
        sender: 'wxid_alice',
        timestamp: 1780330832,
        type: 0,
        content,
      },
    ],
  }
}

test('replays the cached response for the same Idempotency-Key and body', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const app = Fastify()
  registerImportRoutes(app, createContext(root))
  await app.ready()
  t.after(() => app.close())

  const request = {
    method: 'POST' as const,
    url: '/api/v1/imports/idempotent-session',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'batch-1' },
    payload: createPayload('hello'),
  }
  const first = await app.inject(request)
  const replay = await app.inject(request)

  assert.equal(first.statusCode, 200)
  assert.equal(replay.statusCode, 200)
  assert.deepEqual(replay.json(), first.json())

  const db = createContext(root).dbManager.openRawSessionDatabase('idempotent-session', { readonly: true })
  try {
    const row = db.prepare('SELECT COUNT(*) AS count FROM message').get() as { count: number }
    assert.equal(row.count, 1)
  } finally {
    db.close()
  }
})

test('rejects reuse of an Idempotency-Key with a different body', async (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const app = Fastify()
  registerImportRoutes(app, createContext(root))
  await app.ready()
  t.after(() => app.close())

  const first = await app.inject({
    method: 'POST',
    url: '/api/v1/imports/idempotency-conflict',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'batch-1' },
    payload: createPayload('first'),
  })
  const conflict = await app.inject({
    method: 'POST',
    url: '/api/v1/imports/idempotency-conflict',
    headers: { 'content-type': 'application/json', 'idempotency-key': 'batch-1' },
    payload: createPayload('second'),
  })

  assert.equal(first.statusCode, 200)
  assert.equal(conflict.statusCode, 409)
  assert.equal(conflict.json().error.code, 'IDEMPOTENCY_CONFLICT')
  assert.equal(fs.existsSync(path.join(root, 'databases', 'idempotency-conflict.db')), true)
  assert.equal(fs.existsSync(path.join(root, 'idempotency-conflict.db')), false)
})

test('refreshes cached session counts and member names after duplicate-only pushes', async (t) => {
  const root = makeTempDir()
  const app = Fastify()
  const { dbManager, pathProvider } = createContext(root)
  t.after(async () => {
    await app.close()
    dbManager.closeAll()
    fs.rmSync(root, { recursive: true, force: true })
  })
  registerImportRoutes(app, { dbManager })
  registerSessionRoutes(app, { sessionAdapter: createDatabaseManagerAdapter(dbManager), pathProvider })
  const sessionId = 'roster'
  const payload = createPayload('hello')
  payload.meta.type = 'group'
  const push = () => app.inject({ method: 'POST', url: '/api/v1/imports/' + sessionId, payload })
  const readCounts = async () => {
    const list = await app.inject({ method: 'GET', url: '/_web/sessions' })
    const detail = await app.inject({ method: 'GET', url: '/_web/sessions/' + sessionId })
    assert.equal(list.statusCode, 200, list.body)
    assert.equal(detail.statusCode, 200, detail.body)
    return [list.json()[0].memberCount, detail.json().memberCount]
  }
  const initial = await push()
  assert.equal(initial.statusCode, 200, initial.body)
  assert.deepEqual(await readCounts(), [1, 1])

  payload.members = [{ platformId: 'wxid_bob', accountName: 'Bob' }]
  const appended = await push()
  assert.equal(appended.statusCode, 200, appended.body)
  const { batch, session, updates } = appended.json().data
  assert.equal(batch.writtenCount, 0)
  assert.equal(batch.duplicateCount, 1)
  assert.equal(updates.membersAdded, 1)
  assert.equal(session.memberCount, 2)
  assert.deepEqual(await readCounts(), [2, 2])

  payload.members = [{ platformId: 'wxid_alice', accountName: 'Alice Chen' }]
  const renamed = await push()
  assert.equal(renamed.statusCode, 200, renamed.body)
  assert.equal(renamed.json().data.batch.writtenCount, 0)
  assert.equal(renamed.json().data.updates.membersUpdated, 1)
  assert.deepEqual(await readCounts(), [2, 2])
  const stats = getCache<MembersCache>(sessionId, CACHE_KEY_MEMBERS, pathProvider.getCacheDir())
  assert.ok(stats)
  assert.deepEqual(Object.values(stats.members), [{ name: 'Alice Chen', count: 1 }])
})
