import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ImportInProgressError, withDataDirImportLock } from '@openchatlab/node-runtime/src/import/import-lock'
import { CHAT_DB_TABLES } from '@openchatlab/core'
import { BetterSqliteAdapter } from '@openchatlab/node-runtime/src/better-sqlite3-adapter'
import {
  getCache,
  getValidatedOverviewCache,
  CACHE_KEY_MEMBERS,
  CACHE_KEY_OVERVIEW,
} from '@openchatlab/node-runtime/src/cache/session-cache'
import { refreshImportCaches } from './utils'
import { runPostImportHook } from '@openchatlab/node-runtime/src/import/write-outcome'

import { NodePathProvider } from '@openchatlab/node-runtime/src/node-path-provider'
import { raiseChatDbCompatibilityGate } from '@openchatlab/node-runtime/src/migrations/chat-db-migrations'
import { readDataDirCompatibilityMeta } from '@openchatlab/node-runtime/src/data-dir-compat'
import { runImportWrite } from '@openchatlab/node-runtime/src/services/import-service'
import { openRawDatabase, initDbDir, openDatabase, closeDatabase, closeAllDatabases } from '../core/dbCore'
import { streamImport, autoImport } from './streamImport'
import { incrementalImport } from './incrementalImport'

const nativeBinding = path.resolve('apps/cli/native/better_sqlite3.node')

test('Desktop holds the host lock through dispatch and cleanup and repairs the marker on append', async (t) => {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? os.tmpdir()
  const root = fs.mkdtempSync(path.join(baseDir, 'chatlab-desktop-host-'))
  t.after(() => {
    closeAllDatabases()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const dbDir = path.join(root, 'databases')
  initDbDir(dbDir, path.join(root, 'cache'), path.join(root, 'temp'), nativeBinding, path.join(root, 'logs'))
  const file = path.join(root, 'messages.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      chatlab: { version: '0.0.2', exportedAt: 100 },
      meta: { name: 'Test', platform: 'qq', type: 'group' },
      members: [{ platformId: 'a', accountName: 'Alice' }],
      messages: [{ sender: 'a', accountName: 'Alice', timestamp: 42, type: 0, content: 'hi' }],
    })
  )
  const host = {
    getUserDataDir: () => root,
    assertCompatible: () => {},
    raiseCurrentChatDbCompatibilityGate: (schema: number) =>
      raiseChatDbCompatibilityGate(new NodePathProvider(root), { kind: 'desktop', version: '0.25.1' }, schema),
    async deleteSessionDatabaseFiles(id: string) {
      await assert.rejects(
        withDataDirImportLock(root, async () => {}),
        ImportInProgressError
      )
      closeDatabase(id)
      fs.unlinkSync(path.join(dbDir, id + '.db'))
    },
  }
  const first = await streamImport(file, 'setup', undefined, 'existing')
  assert.equal(first.success, true)
  const cached = openDatabase('existing')!
  const result = await runImportWrite(host, () => incrementalImport('existing', file, 'append'))
  assert.equal(cached.open, false)
  assert.equal(result.success, true)
  assert.equal(readDataDirCompatibilityMeta(root)?.minRuntimeVersion, '0.25.1')
  const failed = await runImportWrite(
    {
      ...host,
      raiseCurrentChatDbCompatibilityGate() {
        throw new Error('gate unavailable')
      },
    },
    async () => {
      await assert.rejects(
        withDataDirImportLock(root, async () => {}),
        ImportInProgressError
      )
      const created = await autoImport(file, 'new', undefined, 'new-session')
      openDatabase('new-session')
      return created
    }
  )
  assert.equal(failed.success, false)
  assert.equal(failed.failure?.state, 'removed')
  assert.equal(fs.existsSync(path.join(dbDir, 'new-session.db')), false)
  assert.equal(fs.existsSync(path.join(dbDir, 'existing.db')), true)
  await withDataDirImportLock(root, async () => {})
})

test('a failed Desktop prewarm leaves a cache miss and the next read sees the committed roster', async (t) => {
  const root = fs.mkdtempSync(path.join(process.env.CHATLAB_TEST_TMPDIR ?? os.tmpdir(), 'chatlab-prewarm-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cache = path.join(root, 'cache')
  initDbDir(root, cache, path.join(root, 'temp'), nativeBinding, path.join(root, 'logs'))
  const id = 'prewarm'
  const dbPath = path.join(root, id + '.db')
  const db = new BetterSqliteAdapter(openRawDatabase(dbPath))
  db.exec(CHAT_DB_TABLES)
  db.exec("INSERT INTO member(platform_id,account_name) VALUES ('a','Alice')")
  assert.equal(getValidatedOverviewCache(db, id, cache).totalMembers, 1)
  db.exec("INSERT INTO member(platform_id,account_name) VALUES ('b','Bob')")
  db.close()
  // The optional warm-up query cannot run, but the old cache must not win on the same MAX(message.id).
  await runPostImportHook(refreshImportCaches, db, id)
  assert.equal(getCache(id, CACHE_KEY_MEMBERS, cache), null)
  assert.equal(getCache(id, CACHE_KEY_OVERVIEW, cache), null)
  const current = new BetterSqliteAdapter(openRawDatabase(dbPath, { readonly: true }))
  try {
    assert.equal(getValidatedOverviewCache(current, id, cache).totalMembers, 2)
  } finally {
    current.close()
  }
})
