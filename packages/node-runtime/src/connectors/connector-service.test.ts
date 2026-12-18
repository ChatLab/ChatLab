import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createChatLabTempDir, removeChatLabTempDir } from '../temp-workspace'
import { ConnectorService } from './connector-service'

const fixtures = path.resolve('tests/fixtures/connectors')
const sample = path.join(fixtures, 'sample')
const host = { platform: 'cli', appVersion: '0.37.9', locale: 'en-US' } as const
const full = { mode: 'full', remoteSessionId: 'group' } as const

function workspace(t: TestContext) {
  const dir = createChatLabTempDir('tests', 'protocol-')
  t.after(() => removeChatLabTempDir(dir, 'tests'))
  return dir
}

function faultyPackage(dir: string, fault: string) {
  const manifest = JSON.parse(fs.readFileSync(path.join(sample, 'manifest.json'), 'utf8'))
  fs.copyFileSync(path.join(fixtures, 'fault.mjs'), path.join(dir, 'fault.mjs'))
  manifest.runtime = { type: 'node', entry: 'fault.mjs', args: [fault] }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
}

test('invalid paths, unsupported targets and newer host requirements stop before execution', (t) => {
  const parent = workspace(t)
  const dir = path.join(parent, 'package')
  fs.mkdirSync(dir)
  fs.copyFileSync(path.join(fixtures, 'fault.mjs'), path.join(parent, 'fault.mjs'))
  const manifest = JSON.parse(fs.readFileSync(path.join(sample, 'manifest.json'), 'utf8'))
  for (const [code, fields] of [
    ['INVALID_MANIFEST', { runtime: { type: 'node', entry: '../fault.mjs' } }],
    ['UNSUPPORTED_PLATFORM', { os: [process.platform === 'win32' ? 'linux' : 'win32'] }],
    ['UNSUPPORTED_PLATFORM', { runtime: { type: 'binary', targets: {} } }],
    ['UNSUPPORTED_VERSION', { minChatLabVersion: '99.0.0' }],
  ] as const) {
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, ...fields }))
    assert.throws(() => new ConnectorService({ directory: dir, workDir: dir, host }), { code })
  }
  assert.equal(fs.existsSync(path.join(dir, 'state')), false)
})

test('a failed import yields no cursor; replay uses independent files and empty increments skip the writer', async (t) => {
  const connector = new ConnectorService({ directory: sample, workDir: workspace(t), host })
  const files: string[] = []
  await assert.rejects(
    connector.exportSession(full, async (file) => {
      files.push(file)
      throw new Error('Import busy')
    }),
    /Import busy/
  )
  assert.equal(fs.existsSync(files[0]), false)
  const result = await connector.exportSession(full, async (file) => {
    files.push(file)
    return 3
  })
  assert.equal(result.nextCursor, 'first')
  assert.notEqual(files[0], files[1])
  assert.equal(fs.existsSync(files[1]), false)
  const empty = await connector.exportSession({ ...full, mode: 'incremental', cursor: 'second' }, async () =>
    assert.fail('Unexpected import')
  )
  assert.equal(empty.newMessageCount, 0)
  assert.equal(empty.nextCursor, 'second')
})

test('independent imports never clean another in-flight export', async (t) => {
  const first = new ConnectorService({ directory: sample, workDir: workspace(t), host })
  const second = new ConnectorService({ directory: sample, workDir: workspace(t), host })
  await first.exportSession(full, async (active) => {
    let other = ''
    await second.exportSession(full, async (file) => {
      other = file
      assert.notEqual(active, file)
      return 3
    })
    assert.equal(fs.existsSync(other), false)
    assert.equal(fs.existsSync(active), true)
    return 3
  })
})

test('export pages must keep a whole second together before publishing a cursor', async (t) => {
  const dir = workspace(t)
  faultyPackage(dir, 'split-pages')
  const split = new ConnectorService({ directory: dir, workDir: dir, host })
  let writes = 0
  await assert.rejects(
    split.exportSession(full, async () => ++writes),
    { code: 'INVALID_OUTPUT' }
  )
  assert.equal(writes, 1)

  faultyPackage(dir, 'ordered-pages')
  const ordered = new ConnectorService({ directory: dir, workDir: dir, host })
  assert.deepEqual(await ordered.exportSession(full, async () => 1), { nextCursor: 'done', newMessageCount: 2 })
})

for (const [fault, code] of Object.entries({
  noise: 'PROTOCOL_ERROR',
  oversize: 'PROTOCOL_ERROR',
  'wrong-id': 'PROTOCOL_ERROR',
  version: 'PROTOCOL_ERROR',
  crash: 'PROCESS_CRASHED',
  cancel: 'CANCELLED',
  timeout: 'PROCESS_TIMEOUT',
  shutdown: 'PROCESS_TIMEOUT',
  error: 'EXPORT_FAILED',
  escape: 'INVALID_OUTPUT',
  'split-files': 'INVALID_OUTPUT',
  invalid: 'INVALID_OUTPUT',
  symlink: 'INVALID_OUTPUT',
})) {
  test(
    `connector ${fault}: no writes, no leaked process or files`,
    { skip: fault === 'symlink' && process.platform === 'win32', timeout: 10000 },
    async (t) => {
      const dir = workspace(t)
      faultyPackage(dir, fault)
      const control = new AbortController()
      const connector = new ConnectorService({
        directory: dir,
        workDir: dir,
        host,
        signal: control.signal,
        context: { config: {}, secrets: { value: 'private diagnostic' } },
        exportTimeoutMs: 500,
        stopTimeoutMs: 300,
        onProgress(event) {
          if (fault === 'cancel' && event.stage === 'exporting') control.abort()
        },
      })
      let writes = 0
      await assert.rejects(
        connector.exportSession(full, async () => ++writes),
        (error: Error & { code: string }) => {
          assert.equal(error.code, code, error.message)
          assert.doesNotMatch(error.message, /private diagnostic/)
          return true
        }
      )
      assert.equal(writes, 0)
      const read = (name: string) => fs.readFileSync(path.join(dir, 'state', name), 'utf8')
      assert.throws(() => process.kill(Number(read('pid')), 0), { code: 'ESRCH' })
      if (fault === 'crash' && process.platform !== 'win32') {
        const helper = Number(read('helper'))
        await delay(150)
        assert.throws(() => process.kill(helper, 0), { code: 'ESRCH' })
      }
      if (fault !== 'version') assert.equal(fs.existsSync(read('output')), false)
      if (fault === 'cancel' || fault === 'timeout') assert.ok(read('cancelled'))
    }
  )
}
