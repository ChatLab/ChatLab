import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { initServices, detectPlatform, getRegisteredAdapter, initializeWebWasmServices } from './registry'

describe('detectPlatform', () => {
  it('uses canonical platform identifiers for every runtime', () => {
    assert.equal(detectPlatform({ isElectron: true, isWebWasm: false }), 'electron')
    assert.equal(detectPlatform({ isElectron: false, isWebWasm: false }), 'cli-web')
    assert.equal(detectPlatform({ isElectron: false, isWebWasm: true }), 'web-wasm')
  })
})

describe('initializeWebWasmServices', () => {
  it('initializes Web WASM adapters only through the entry-provided initializer', async () => {
    const adapter = { runtime: 'web-wasm' }

    await initializeWebWasmServices(({ register }) => register('test-web-wasm', adapter))

    assert.equal(getRegisteredAdapter('test-web-wasm'), adapter)
  })
})

it('CLI Web uses export handles directly and requires a new session before deleting originals', async (t) => {
  const requests: string[] = []
  const originals = ['a', 'b']
  const handles = ['first', 'second']
  let output: string | undefined
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push(url)
    const body = JSON.parse(String(init.body))
    if (url === '/_web/sessions/export-for-merge') {
      assert.deepEqual(body.sessionIds, originals)
      return Response.json({
        success: true,
        handles: handles.map((handle, i) => ({ handle, sessionId: originals[i] })),
      })
    }
    assert.deepEqual(body.handles, handles)
    if (url === '/_web/merge/conflicts') return Response.json({ conflicts: [], totalMessages: 2 })
    assert.equal(body.sessionGapThreshold, 7200)
    assert.equal(body.format, 'json')
    return Response.json({ success: true, sessionId: output })
  })
  await initServices()
  const { useMergeService, usePlatformService } = await import('./index')
  assert.ok(await usePlatformService().getVersion())
  const service = useMergeService()
  await assert.rejects(service.parseFile('/tmp/local.json'))
  const exported = await service.exportSessions(originals)
  assert.equal((await service.checkConflicts(exported)).totalMessages, 2)
  const merge = () => service.execute({ handles: exported, outputName: 'Chat', sessionGapThreshold: 7200 }, originals)
  await assert.rejects(merge(), /unconfirmed/)
  output = originals[1]
  await assert.rejects(merge(), /unconfirmed/)
  output = 'new'
  assert.equal(await merge(), 'new')
  assert.deepEqual(requests, [
    '/_web/sessions/export-for-merge',
    '/_web/merge/conflicts',
    ...Array(3).fill('/_web/merge/execute'),
  ])
})
