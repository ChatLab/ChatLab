import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import type { ConfigManager } from '@openchatlab/sync'

test('stopping a pending external API listener never publishes its late port or retries a fallback', async (t) => {
  const noop = () => {}
  await t.mock.module('electron', { namedExports: { app: { getVersion: () => '1.0.0' } } })
  await t.mock.module('./logger', { namedExports: { apiLogger: { info: noop, warn: noop, error: noop } } })
  await t.mock.module('../runtime/compat', { namedExports: { getDesktopAppVersion: () => '1.0.0' } })
  await t.mock.module('./routes/import', { namedExports: { registerImportRoutes: noop } })
  await t.mock.module('./rest-session-provider', { namedExports: { createDesktopRestSessionProvider: () => ({}) } })
  await t.mock.module('@openchatlab/http-routes/rest', {
    namedExports: { registerSystemRoutes: noop, registerRestSessionRoutes: noop },
  })
  const ports: number[] = []
  const active = new Set<number>()
  const ready = Promise.withResolvers<void>()
  await t.mock.module('./server', {
    namedExports: {
      createServer: () => {
        let port: number
        return {
          async listen(opts: { port: number }) {
            port = opts.port
            ports.push(port)
            if (port === 5200) throw Object.assign(Error('busy'), { code: 'EADDRINUSE' })
            await ready.promise
            active.add(port)
          },
          async close() {
            active.delete(port)
          },
        }
      },
    },
  })
  const { createExternalApi } = await import('./index.js')
  const config = { enabled: true, port: 5200 }
  const api = createExternalApi({ load: () => config, ensureToken: noop, save: noop } as unknown as ConfigManager)
  const starting = Promise.all([api.autoStart(), api.autoStart()])
  await turn()
  assert.deepEqual(ports, [5200, 5201])
  const stopped = api.close()
  ready.resolve()
  await Promise.all([starting, stopped])
  assert.equal(active.size, 0)
  assert.equal(api.getStatus().running, false)
  await api.autoStart()
  assert.deepEqual(ports, [5200, 5201])
})
