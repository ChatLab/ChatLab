import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createChatLabTempDir, removeChatLabTempDir } from '@openchatlab/node-runtime'

const sample = 'tests/fixtures/connectors/sample'

test('connector CLI requires trust, discovers sessions and verifies two pulls in disposable SQLite', (t) => {
  const root = createChatLabTempDir('tests', 'connector-cli-')
  t.after(() => removeChatLabTempDir(root, 'tests'))
  const run = (args: string[], expectedStatus = 0) => {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'apps/cli/src/cli.ts', 'connector', ...args, '--json'],
      {
        encoding: 'utf8',
        timeout: 30000,
        env: {
          ...process.env,
          HOME: root,
          USERPROFILE: root,
          CHATLAB_TEMP_ROOT: root,
          CHATLAB_DATA_DIR: path.join(root, 'ordinary-data'),
        },
      }
    )
    assert.equal(child.status, expectedStatus, child.stderr || child.stdout)
    return JSON.parse(child.stdout)
  }

  const preview = run(['dev', sample]).data
  assert.equal(preview.id, 'example.sample')
  assert.equal(preview.executed, false)
  const denied = run(['dev', sample, '--discover'], 1)
  assert.equal(denied.error.code, 'CONFIRMATION_REQUIRED')
  assert.equal(fs.existsSync(path.join(root, 'connectors')), false)
  const list = run(['dev', sample, '--allow-run', '--discover']).data
  assert.deepEqual(
    list.sessions.map((item: { id: string }) => item.id),
    ['one', 'group']
  )

  const result = run(['verify', sample, '--allow-run', '--export', 'group']).data
  assert.deepEqual(result.newMessages, [3, 2])
  assert.equal(result.totalMessages, 5)
  assert.equal(result.members, 2)
  assert.equal(result.hasOwner, true)
  const replay = run(['verify', sample, '--allow-run', '--export', 'one']).data
  assert.deepEqual(replay.newMessages, [3, 0])
  assert.equal(replay.totalMessages, 3)

  const install = run(['install', sample])
  assert.equal(install.meta.dryRun, true)
  assert.deepEqual(run(['list']).data, [])
  const { id, checksum } = install.data
  assert.equal(run(['install', sample, '--confirm', checksum]).meta.dryRun, false)
  assert.equal(run(['list']).data[0].id, id)
  assert.equal(run(['discover', id], 1).error.code, 'CONFIRMATION_REQUIRED')
  assert.deepEqual(run(['discover', id, '--allow-run']).data, list)
  run(['uninstall', id])
  assert.deepEqual(run(['list']).data, [])
  assert.equal(fs.existsSync(path.join(root, 'ordinary-data')), false)
  assert.deepEqual(fs.readdirSync(path.join(root, 'connectors')), [])
})
