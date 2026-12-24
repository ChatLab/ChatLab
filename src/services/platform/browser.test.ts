import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserPlatformAdapter } from './browser'

test('provides browser-local platform defaults without a CLI Web backend', async () => {
  const adapter = new BrowserPlatformAdapter('0.32.0')

  assert.equal(await adapter.getVersion(), '0.32.0')
  assert.equal(await adapter.getAnalyticsEnabled(), false)
  assert.deepEqual(await adapter.setAnalyticsEnabled(true), { success: false })
  assert.equal((await adapter.copyImageToClipboard('data:image/png;base64,')).success, false)
  assert.deepEqual(await adapter.getUpdateInfo(), {
    hasUpdate: false,
    currentVersion: '0.32.0',
  })
})
