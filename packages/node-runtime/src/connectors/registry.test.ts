import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { writeZipFixture } from '../import/archive/test-utils'
import { createChatLabTempDir, removeChatLabTempDir } from '../temp-workspace'
import { ConnectorRegistry } from './registry'

const sample = path.resolve('tests/fixtures/connectors/sample')
const manifest = JSON.parse(fs.readFileSync(path.join(sample, 'manifest.json'), 'utf8'))
const host = { platform: 'cli', appVersion: '0.37.9', locale: 'en-US' } as const

function workspace(t: TestContext) {
  const root = createChatLabTempDir('tests', 'connector-install-')
  t.after(() => removeChatLabTempDir(root, 'tests'))
  const system = path.join(root, 'system')
  const registry = new ConnectorRegistry(system, host.appVersion)
  return { root, system, registry, archive: path.join(root, 'sample.clb-plugin') }
}

test('preview and confirmation never execute code; confirmation binds all files, not just the manifest', async (t) => {
  const { root, system, registry, archive } = workspace(t)
  const marker = path.join(root, 'executed')
  const pack = (data: string) =>
    writeZipFixture(archive, [
      {
        name: 'sample/manifest.json',
        content: JSON.stringify({
          ...manifest,
          author: 'Example',
          description: { 'en-US': 'Local data' },
          permissions: ['filesystem.read'],
        }),
      },
      {
        name: 'sample/entry.mjs',
        content: "import fs from 'node:fs'; fs.writeFileSync(" + JSON.stringify(marker) + ", 'run')",
      },
      { name: 'sample/helper.js', content: data },
    ])
  pack('original')
  const preview = await registry.preview(archive)
  assert.equal(preview.source, 'sample.clb-plugin')
  assert.equal(preview.author, 'Example')
  assert.equal(preview.description?.['en-US'], 'Local data')
  assert.deepEqual(preview.permissions, ['filesystem.read'])
  assert.ok(preview.risk)
  assert.deepEqual(registry.list(), [])
  assert.equal(fs.existsSync(system), false)
  pack('changed')
  await assert.rejects(registry.install(archive, preview.checksum), { code: 'PACKAGE_CHANGED' })
  assert.deepEqual(registry.list(), [])
  const current = await registry.preview(archive)
  await registry.install(archive, current.checksum)
  assert.equal(fs.existsSync(marker), false)
  assert.equal(new ConnectorRegistry(system, host.appVersion).list()[0].id, preview.id)
  await assert.rejects(registry.install(archive, current.checksum), { code: 'ALREADY_INSTALLED' })
  const helper = path.join(system, 'plugins/connectors', preview.id, 'helper.js')
  assert.equal(fs.readFileSync(helper, 'utf8'), 'changed')
  fs.writeFileSync(helper, 'modified after confirmation')
  await assert.rejects(
    registry.withConnector(preview.id, { host, workDir: root }, (service) => service.listSessions()),
    {
      code: 'PACKAGE_CHANGED',
    }
  )
  assert.equal(fs.existsSync(marker), false)
})

test(
  'installed archives can run bundled helpers with owner-only permissions',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root, system, registry, archive } = workspace(t)
    const entry = fs.readFileSync(path.join(sample, 'entry.mjs'), 'utf8')
    writeZipFixture(archive, [
      { name: 'manifest.json', content: JSON.stringify(manifest) },
      {
        name: 'entry.mjs',
        content: "import { execFileSync } from 'node:child_process'\nexecFileSync('./bin/helper')\n" + entry,
        unixMode: 0o100644,
      },
      { name: 'bin/helper', content: '#!/bin/sh\nexit 0\n', unixMode: 0o104755 },
    ])
    const { id, checksum } = await registry.preview(archive)
    await registry.install(archive, checksum)
    const dir = path.join(system, 'plugins/connectors', id)
    assert.equal(fs.statSync(path.join(dir, 'bin/helper')).mode & 0o7777, 0o700)
    assert.equal(fs.statSync(path.join(dir, 'entry.mjs')).mode & 0o7777, 0o600)
    const { sessions } = await registry.withConnector(id, { host, workDir: root }, (service) => service.listSessions())
    assert.ok(sessions.length)
  }
)

test('unsafe entries and non-portable paths cannot escape staging or shadow package files', async (t) => {
  const { registry, archive } = workspace(t)
  for (const entry of [
    { name: '../outside' },
    { name: 'bad:stream' },
    { name: 'ENTRY.mjs' },
    { name: 'link', unixMode: 0o120777 },
    { name: 'large', content: Buffer.alloc(1024 * 1024) },
  ]) {
    writeZipFixture(archive, [
      { name: 'manifest.json', content: JSON.stringify(manifest) },
      { name: 'entry.mjs', content: '// regular file' },
      { content: 'entry.mjs', ...entry },
    ])
    await assert.rejects(registry.preview(archive), { code: 'INVALID_PACKAGE' }, entry.name)
  }
  assert.deepEqual(registry.list(), [])
})

test('uninstall cancels an active export before deleting only the installed program', { timeout: 15000 }, async (t) => {
  const { root, system, registry, archive } = workspace(t)
  writeZipFixture(archive, [
    {
      name: 'manifest.json',
      content: JSON.stringify({ ...manifest, runtime: { ...manifest.runtime, args: ['cancel'] } }),
    },
    { name: 'entry.mjs', content: fs.readFileSync(path.join(sample, '../fault.mjs')) },
  ])
  const { id, checksum } = await registry.preview(archive)
  await registry.install(archive, checksum)
  const dir = path.join(system, 'plugins/connectors', id)
  const retained = [
    'data/databases/session.db',
    'settings/data-sources.json',
    'plugins-data/' + id + '/source/state/marker',
  ]
  for (const item of retained) {
    const file = path.join(system, item)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'retain')
  }
  const started = Promise.withResolvers<void>()
  const running = registry.withConnector(
    id,
    {
      host,
      workDir: root,
      onProgress: () => started.resolve(),
      exportTimeoutMs: 3000,
    },
    (service) =>
      service.exportSession({ mode: 'full', remoteSessionId: 'one' }, async () => assert.fail('unexpected import'))
  )
  const cancelled = assert.rejects(running, { code: 'CANCELLED' })
  await Promise.race([started.promise, running])
  const readState = (file: string) => fs.readFileSync(path.join(root, 'state', file), 'utf8')
  const pid = Number(readState('pid'))
  const other = new ConnectorRegistry(system, host.appVersion)
  await other.uninstall(id)
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  assert.equal(fs.existsSync(dir), false)
  assert.equal(fs.existsSync(readState('output')), false)
  assert.ok(readState('cancelled'))
  await cancelled
  assert.deepEqual(registry.list(), [])
  for (const item of retained) assert.equal(fs.readFileSync(path.join(system, item), 'utf8'), 'retain')
  assert.ok(fs.existsSync(archive))
})

test('a crashed uninstall does not permanently block a still-installed connector', async (t) => {
  const { root, system, registry } = workspace(t)
  const { id, checksum } = await registry.preview(sample)
  await registry.install(sample, checksum)
  const runs = path.join(system, 'plugins', '.runs-' + id)
  fs.mkdirSync(runs)
  const exited = spawnSync(process.execPath, ['--version'])
  assert.equal(exited.status, 0)
  fs.writeFileSync(path.join(runs, 'stop'), String(exited.pid))
  const { sessions } = await registry.withConnector(id, { host, workDir: root }, (service) => service.listSessions())
  assert.ok(sessions.length)
})

test('unknown IDs, unregistered directories and damaged indexes never authorize deletion', async (t) => {
  const { system, registry } = workspace(t)
  const dir = path.join(system, 'plugins/connectors/example.other')
  fs.mkdirSync(dir, { recursive: true })
  for (const id of ['../connectors', 'example.other']) await assert.rejects(registry.uninstall(id))
  const index = path.join(system, 'plugins/registry.json')
  fs.writeFileSync(index, '{')
  const { checksum } = await registry.preview(sample)
  await assert.rejects(registry.install(sample, checksum), { code: 'INVALID_REGISTRY' })
  assert.equal(fs.readFileSync(index, 'utf8'), '{')
  assert.ok(fs.existsSync(dir))
})
