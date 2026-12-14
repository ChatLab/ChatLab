import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkInstallation } from './installation-check'

test('installation check exercises native queries and rejects missing or empty Web assets even with SPA fallback', async (t) => {
  const root = mkdtempSync(join(process.env.CHATLAB_TEST_TMPDIR ?? tmpdir(), 'cli-install-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const web = join(root, 'dist-cli-web')
  await assert.rejects(checkInstallation(web), /dist-cli-web/)
  mkdirSync(join(web, 'assets'), { recursive: true })
  const index = join(web, 'index.html')
  await assert.rejects(checkInstallation(web), /index\.html/)
  writeFileSync(index, '<html><body>missing entry</body></html>')
  await assert.rejects(checkInstallation(web), /script/i)

  writeFileSync(index, '<link rel="modulepreload" href="/assets/vendor.js">')
  writeFileSync(join(web, 'assets', 'vendor.js'), 'export {}')
  await assert.rejects(checkInstallation(web), /entry script/i)

  writeFileSync(
    index,
    '<script type="module" crossorigin src="/assets/entry.js"></script><link rel="stylesheet" href="/assets/style.css">'
  )
  await assert.rejects(checkInstallation(web), /entry\.js/)
  writeFileSync(join(web, 'assets', 'entry.js'), 'console.log(1)')
  writeFileSync(join(web, 'assets', 'style.css'), '')
  await assert.rejects(checkInstallation(web), /style\.css/)
  writeFileSync(join(web, 'assets', 'style.css'), 'body { margin: 0 }')
  const result = await checkInstallation(web)
  assert.match(result.sqlite, /^\d+\./)
  assert.match(result.vector, /^v?\d+\./)
  assert.equal(result.assets, 2)
})
