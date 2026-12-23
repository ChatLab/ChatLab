import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import {
  applyPendingNodeDataDirMigration,
  copyDirMerge,
  createPendingDataDirMigration,
  createNodeDataDirSwitch,
  deletePendingDataDirCleanup,
  dismissPendingDataDirCleanupNotice,
  getPendingDataDirCleanups,
  getPendingNodeDataDirMigration,
  isExistingUserDataDir,
  registerPendingDataDirCleanup,
  runPendingDataDirMigration,
} from './data-dir-switch'
import { applyPendingNodeDataDirMigrationIfNeeded, NodePathProvider } from './node-path-provider'

function makeTempDir(): string {
  const baseDir = process.env.CHATLAB_TEST_TMPDIR ?? (fs.existsSync('/private/tmp') ? '/private/tmp' : os.tmpdir())
  return fs.mkdtempSync(path.join(baseDir, 'chatlab-data-switch-'))
}

function writeFile(filePath: string, content = 'data'): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf-8')
}

test('createPendingDataDirMigration records a restart-time migration without mutating config', () => {
  const pending = createPendingDataDirMigration({
    from: '/old/data',
    to: '/new/data',
    migrate: true,
    targetWasEmpty: true,
  })

  assert.equal(pending.from, '/old/data')
  assert.equal(pending.to, '/new/data')
  assert.equal(pending.migrate, true)
  assert.equal(pending.deleteSourceOnSuccess, false)
  assert.match(pending.createdAt, /^\d{4}-\d{2}-\d{2}T/)
})

test('runPendingDataDirMigration writes config only after copy succeeds', () => {
  const root = makeTempDir()
  const source = path.join(root, 'source')
  const target = path.join(root, 'target')
  writeFile(path.join(source, 'databases', 'session.db'), 'sqlite')

  let configuredDir = source
  let pendingCleared = false
  let pendingCleanup: { sourceDir: string; targetDir: string } | null = null

  const result = runPendingDataDirMigration(
    createPendingDataDirMigration({ from: source, to: target, migrate: true, targetWasEmpty: true }),
    {
      writeUserDataDir(dir) {
        configuredDir = dir
      },
      clearPendingMigration() {
        pendingCleared = true
      },
      recordPendingCleanup(sourceDir, targetDir) {
        pendingCleanup = { sourceDir, targetDir }
      },
    }
  )

  assert.equal(result.success, true)
  assert.equal(configuredDir, target)
  assert.equal(pendingCleared, true)
  assert.deepEqual(pendingCleanup, { sourceDir: source, targetDir: target })
  assert.equal(fs.readFileSync(path.join(target, 'databases', 'session.db'), 'utf-8'), 'sqlite')
})

test('runPendingDataDirMigration keeps old config and pending task when copy fails', () => {
  const root = makeTempDir()
  const source = path.join(root, 'source')
  const target = path.join(root, 'target')
  writeFile(path.join(source, 'databases', 'session.db'), 'sqlite')

  let configuredDir = source
  let pendingCleared = false

  const result = runPendingDataDirMigration(
    createPendingDataDirMigration({ from: source, to: target, migrate: true, targetWasEmpty: true }),
    {
      copyDirMerge() {
        return { copied: 0, skipped: 0, errors: ['copy failed'] }
      },
      writeUserDataDir(dir) {
        configuredDir = dir
      },
      clearPendingMigration() {
        pendingCleared = true
      },
    }
  )

  assert.equal(result.success, false)
  assert.equal(configuredDir, source)
  assert.equal(pendingCleared, false)
  assert.equal(fs.existsSync(path.join(target, 'databases', 'session.db')), false)
})

test('runPendingDataDirMigration fails when source directory is missing', () => {
  const root = makeTempDir()
  const source = path.join(root, 'missing-source')
  const target = path.join(root, 'target')

  let configuredDir = source
  let pendingCleared = false

  const result = runPendingDataDirMigration(
    createPendingDataDirMigration({ from: source, to: target, migrate: true, targetWasEmpty: true }),
    {
      writeUserDataDir(dir) {
        configuredDir = dir
      },
      clearPendingMigration() {
        pendingCleared = true
      },
    }
  )

  assert.equal(result.success, false)
  assert.equal(configuredDir, source)
  assert.equal(pendingCleared, false)
  assert.equal(fs.existsSync(target), false)
})

test('isExistingUserDataDir accepts current user data layout without settings directory', () => {
  const root = makeTempDir()
  const dataDir = path.join(root, 'data')
  writeFile(path.join(dataDir, '.chatlab'), 'ChatLab Data Directory')
  fs.mkdirSync(path.join(dataDir, 'databases'), { recursive: true })

  assert.equal(isExistingUserDataDir(dataDir), true)
})

test('createNodeDataDirSwitch accepts existing CLI data directories without marker', () => {
  const root = makeTempDir()
  const currentDir = path.join(root, 'current')
  const targetDir = path.join(root, 'previous-cli-data')
  writeFile(path.join(currentDir, 'databases', 'current.db'), 'sqlite')
  writeFile(path.join(targetDir, 'databases', 'session.db'), 'sqlite')

  const result = createNodeDataDirSwitch({
    systemDir: path.join(root, 'system'),
    currentDir,
    targetDir,
    migrate: true,
  })

  assert.equal(result.success, true)
  assert.equal(result.requiresRelaunch, true)
})

test('createNodeDataDirSwitch rejects unsafe migration targets without creating a pending task', (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const currentDir = path.join(root, 'current')
  writeFile(path.join(currentDir, 'databases', 'current.db'), 'sqlite')

  const unrelatedDir = path.join(root, 'unrelated')
  writeFile(path.join(unrelatedDir, 'personal.txt'), 'keep me')

  const cases = [
    {
      name: 'system directory',
      targetDir: process.platform === 'win32' ? 'C:\\Windows\\ChatLab' : '/usr/chatlab',
      expectedError: /System directories/,
    },
    {
      name: 'target nested inside current data directory',
      targetDir: path.join(currentDir, 'nested'),
      expectedError: /cannot be inside current data directory/,
    },
    {
      name: 'non-empty unrelated directory',
      targetDir: unrelatedDir,
      expectedError: /not empty and is not a ChatLab data directory/,
    },
  ]

  for (const entry of cases) {
    const systemDir = path.join(root, `system-${entry.name.replaceAll(' ', '-')}`)
    const result = createNodeDataDirSwitch({
      systemDir,
      currentDir,
      targetDir: entry.targetDir,
      migrate: true,
    })

    assert.equal(result.success, false, entry.name)
    assert.match(result.error ?? '', entry.expectedError, entry.name)
    assert.equal(getPendingNodeDataDirMigration(systemDir), null, entry.name)
  }
})

test('NodePathProvider marks CLI-created data directories', () => {
  const root = makeTempDir()
  const dataDir = path.join(root, 'data')
  const provider = new NodePathProvider(dataDir)

  provider.ensureAllDirs()

  assert.equal(fs.readFileSync(path.join(dataDir, '.chatlab'), 'utf-8'), 'ChatLab Data Directory')
})

test('createNodeDataDirSwitch writes pending migration under the system settings directory', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const currentDir = path.join(root, 'current')
  const targetDir = path.join(root, 'target')
  writeFile(path.join(currentDir, 'databases', 'session.db'), 'sqlite')

  const result = createNodeDataDirSwitch({ systemDir, currentDir, targetDir, migrate: true })
  const pending = getPendingNodeDataDirMigration(systemDir)

  assert.equal(result.success, true)
  assert.equal(result.requiresRelaunch, true)
  assert.equal(pending?.from, currentDir)
  assert.equal(pending?.to, targetDir)
})

test('applyPendingNodeDataDirMigration preserves old data directory for manual cleanup', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const currentDir = path.join(root, 'current')
  const targetDir = path.join(root, 'target')
  writeFile(path.join(currentDir, '.chatlab'), 'ChatLab Data Directory')
  writeFile(path.join(currentDir, 'databases', 'session.db'), 'sqlite')

  const switchResult = createNodeDataDirSwitch({ systemDir, currentDir, targetDir, migrate: true })
  assert.equal(switchResult.success, true)

  const writes: Array<{ section: string; key: string; value: unknown }> = []
  const result = applyPendingNodeDataDirMigration(systemDir, {
    writeConfigField(section, key, value) {
      writes.push({ section, key, value })
    },
  })

  assert.equal(result.success, true)
  assert.equal(fs.existsSync(currentDir), true)
  assert.equal(fs.readFileSync(path.join(targetDir, 'databases', 'session.db'), 'utf-8'), 'sqlite')
  assert.equal(getPendingNodeDataDirMigration(systemDir), null)
  assert.deepEqual(
    getPendingDataDirCleanups(systemDir).map(({ sourceDir, targetDir: cleanupTargetDir, noticeDismissed }) => ({
      sourceDir,
      targetDir: cleanupTargetDir,
      noticeDismissed,
    })),
    [{ sourceDir: currentDir, targetDir, noticeDismissed: false }]
  )
  assert.deepEqual(writes, [
    { section: 'data', key: 'user_data_dir', value: targetDir },
    { section: 'data', key: 'electron_migration_done', value: true },
  ])
})

test('returning to a default directory with a stale copy keeps the latest chat active', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const defaultDir = path.join(systemDir, 'data')
  const external = path.join(root, 'external')
  const file = (dir: string) => path.join(dir, 'databases', 'chat.db')
  fs.mkdirSync(path.dirname(file(defaultDir)), { recursive: true })
  const original = new Database(file(defaultDir))
  original.exec('CREATE TABLE message (id INTEGER PRIMARY KEY); INSERT INTO message VALUES (1)')
  original.close()

  let currentDir = defaultDir
  const apply = () =>
    applyPendingNodeDataDirMigration(systemDir, {
      writeConfigField(_, key, value) {
        if (key === 'user_data_dir') currentDir = String(value)
      },
    })
  const reset = () => createNodeDataDirSwitch({ systemDir, currentDir, defaultDir, targetDir: null })
  assert.equal(createNodeDataDirSwitch({ systemDir, currentDir, targetDir: external }).success, true)
  assert.equal(apply().success, true)
  assert.equal(currentDir, external)
  // Identical copies are safe, but the active database can change before restart.
  assert.equal(reset().success, true)
  const db = new Database(file(external))
  db.exec('INSERT INTO message VALUES (2)')
  db.close()
  assert.equal(apply().success, false)
  assert.equal(currentDir, external)
  assert.equal(reset().success, false)
  for (const [dir, expected] of [
    [currentDir, 2],
    [defaultDir, 1],
  ] as const) {
    const stored = new Database(file(dir), { readonly: true })
    assert.equal(stored.prepare('SELECT COUNT(*) FROM message').pluck().get(), expected)
    stored.close()
  }
})

test('retrying a partially failed migration refuses a stale copy until the databases match', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const source = path.join(root, 'source')
  const target = path.join(root, 'target')
  const sourceDb = path.join(source, 'databases', 'session.db')
  const targetDb = path.join(target, 'databases', 'session.db')
  writeFile(sourceDb, 'before-first-attempt')

  const pending = createPendingDataDirMigration({ from: source, to: target, migrate: true, targetWasEmpty: true })
  const firstResult = runPendingDataDirMigration(pending, {
    copyDirMerge(src, dest, mkdir) {
      const stats = copyDirMerge(src, dest, mkdir)
      stats.errors.push('simulated later-file failure')
      return stats
    },
    writeUserDataDir() {
      // The failed attempt must not commit the target path.
    },
    clearPendingMigration() {
      // The failed attempt must keep the pending task.
    },
  })
  assert.equal(firstResult.success, false)

  writeFile(sourceDb, 'new-data-after-failed-attempt')
  let active = source
  const retry = () =>
    runPendingDataDirMigration(pending, {
      writeUserDataDir(dir) {
        active = dir
      },
      clearPendingMigration: () => {},
      recordPendingCleanup(sourceDir, targetDir) {
        registerPendingDataDirCleanup(systemDir, { sourceDir, targetDir })
      },
    })

  assert.equal(retry().success, false)
  assert.equal(active, source)
  assert.equal(fs.readFileSync(sourceDb, 'utf-8'), 'new-data-after-failed-attempt')
  assert.equal(fs.readFileSync(targetDb, 'utf-8'), 'before-first-attempt')
  fs.copyFileSync(sourceDb, targetDb)
  writeFile(targetDb + '-wal', 'pending changes')
  assert.equal(retry().success, false)
  fs.unlinkSync(targetDb + '-wal')
  assert.equal(retry().success, true)
  assert.equal(active, target)
  assert.deepEqual(getPendingDataDirCleanups(systemDir), [])
})

test('pending data directory cleanup can be dismissed and deleted explicitly', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const currentDir = path.join(root, 'current')
  const targetDir = path.join(root, 'target')
  writeFile(path.join(currentDir, '.chatlab'), 'ChatLab Data Directory')
  writeFile(path.join(currentDir, 'databases', 'session.db'), 'sqlite')

  const switchResult = createNodeDataDirSwitch({ systemDir, currentDir, targetDir, migrate: true })
  assert.equal(switchResult.success, true)
  assert.equal(
    applyPendingNodeDataDirMigration(systemDir, {
      writeConfigField() {
        // Config persistence is covered by the preceding adapter-level test.
      },
    }).success,
    true
  )

  const [cleanup] = getPendingDataDirCleanups(systemDir)
  assert.ok(cleanup)
  assert.equal(dismissPendingDataDirCleanupNotice(systemDir, cleanup.id), true)
  assert.equal(getPendingDataDirCleanups(systemDir)[0]?.noticeDismissed, true)

  const deleteResult = deletePendingDataDirCleanup(systemDir, targetDir, cleanup.id)
  assert.equal(deleteResult.success, true)
  assert.equal(fs.existsSync(currentDir), false)
  assert.deepEqual(getPendingDataDirCleanups(systemDir), [])
})

test('manual cleanup refuses directories that are still in use or no longer contain ChatLab data', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const sourceDir = path.join(root, 'source')
  const targetDir = path.join(root, 'target')
  writeFile(path.join(sourceDir, '.chatlab'), 'ChatLab Data Directory')
  writeFile(path.join(sourceDir, 'databases', 'session.db'), 'sqlite')

  const inUse = registerPendingDataDirCleanup(systemDir, { sourceDir, targetDir })
  assert.ok(inUse)
  assert.equal(deletePendingDataDirCleanup(systemDir, sourceDir, inUse.id).success, false)
  assert.equal(fs.existsSync(sourceDir), true)

  fs.rmSync(path.join(sourceDir, '.chatlab'))
  fs.rmSync(path.join(sourceDir, 'databases'), { recursive: true })
  writeFile(path.join(sourceDir, 'personal.txt'), 'keep me')
  const unrecognizedResult = deletePendingDataDirCleanup(systemDir, targetDir, inUse.id)
  assert.equal(unrecognizedResult.success, false)
  assert.equal(fs.readFileSync(path.join(sourceDir, 'personal.txt'), 'utf-8'), 'keep me')
})

test('manual cleanup refuses source directories that contain or are contained by the system directory', (t) => {
  const root = makeTempDir()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cases = [
    {
      name: 'source contains system directory',
      sourceDir: path.join(root, 'parent-source'),
      systemDir: path.join(root, 'parent-source', 'system'),
    },
    {
      name: 'source is inside system directory',
      sourceDir: path.join(root, 'system-parent', 'nested-source'),
      systemDir: path.join(root, 'system-parent'),
    },
  ]

  for (const entry of cases) {
    const currentDir = path.join(root, `current-${entry.name.replaceAll(' ', '-')}`)
    writeFile(path.join(entry.sourceDir, '.chatlab'), 'ChatLab Data Directory')
    writeFile(path.join(entry.sourceDir, 'databases', 'session.db'), 'sqlite')

    const cleanup = registerPendingDataDirCleanup(entry.systemDir, {
      sourceDir: entry.sourceDir,
      targetDir: currentDir,
    })
    assert.ok(cleanup, entry.name)

    const result = deletePendingDataDirCleanup(entry.systemDir, currentDir, cleanup.id)

    assert.equal(result.success, false, entry.name)
    assert.match(result.error ?? '', /overlaps a directory still in use/, entry.name)
    assert.equal(fs.existsSync(path.join(entry.sourceDir, 'databases', 'session.db')), true, entry.name)
    assert.equal(getPendingDataDirCleanups(entry.systemDir).length, 1, entry.name)
  }
})

test('switching back to a preserved directory removes it from cleanup candidates', () => {
  const root = makeTempDir()
  const systemDir = path.join(root, 'system')
  const firstDir = path.join(root, 'first')
  const secondDir = path.join(root, 'second')

  registerPendingDataDirCleanup(systemDir, { sourceDir: firstDir, targetDir: secondDir })
  registerPendingDataDirCleanup(systemDir, { sourceDir: secondDir, targetDir: firstDir })

  assert.deepEqual(
    getPendingDataDirCleanups(systemDir).map((cleanup) => cleanup.sourceDir),
    [secondDir]
  )
})

test('createNodeDataDirSwitch rejects data directory changes while CHATLAB_DATA_DIR is active', () => {
  const root = makeTempDir()
  const result = createNodeDataDirSwitch({
    systemDir: path.join(root, 'system'),
    currentDir: path.join(root, 'current'),
    targetDir: path.join(root, 'target'),
    migrate: true,
    envDataDir: '/env/data',
  })

  assert.equal(result.success, false)
})

test('applyPendingNodeDataDirMigrationIfNeeded skips while CHATLAB_DATA_DIR is active', () => {
  const originalEnvDir = process.env.CHATLAB_DATA_DIR
  process.env.CHATLAB_DATA_DIR = '/env/data'

  try {
    const result = applyPendingNodeDataDirMigrationIfNeeded()
    assert.equal(result.success, true)
    assert.equal(result.skipped, true)
  } finally {
    if (originalEnvDir === undefined) {
      delete process.env.CHATLAB_DATA_DIR
    } else {
      process.env.CHATLAB_DATA_DIR = originalEnvDir
    }
  }
})
