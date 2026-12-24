import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ImportInProgressError, withDataDirImportLock } from '@openchatlab/node-runtime/src/import/import-lock'
import { NodePathProvider } from '@openchatlab/node-runtime/src/node-path-provider'
import { raiseChatDbCompatibilityGate } from '@openchatlab/node-runtime/src/migrations/chat-db-migrations'
import { readDataDirCompatibilityMeta } from '@openchatlab/node-runtime/src/data-dir-compat'
import { runImportWrite } from '@openchatlab/node-runtime/src/services/import-service'
import { initDbDir, openDatabase, closeDatabase, closeAllDatabases } from '../core/dbCore'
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
