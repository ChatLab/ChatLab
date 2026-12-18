import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { createServer as createViteServer, loadConfigFromFile } from 'vite'
import { createApiServer } from '../packages/http-routes/src/server'
import { registerConnectorRoutes } from '../packages/http-routes/src/routes/web/connectors'

test('CLI Web dev proxy allows same-origin connector removal but rejects another local origin', async (t) => {
  const host = '127.0.0.1'
  const api = createApiServer()
  t.after(() => api.close())
  const installed = new Set(['example.sample'])
  registerConnectorRoutes(
    api,
    { serverInfo: { host }, dsManager: { loadAll: () => [] } },
    { stopSetup: async () => {}, registry: { uninstall: (id) => installed.delete(id) } }
  )
  const target = await api.listen({ host, port: 0 })

  // Exercise Vite's actual proxy behavior without launching the user's CLI backend.
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'development' }, 'vite.cli-web.config.mts')
  const rule = config.server.proxy['/_web']
  const proxy = { '/_web': typeof rule === 'string' ? target : { ...rule, target } }
  const vite = await createViteServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null, proxy },
  })
  t.after(() => vite.close())
  const web = createServer(vite.middlewares).listen(0, host)
  t.after(() => web.close())
  await once(web, 'listening')
  const origin = `http://${host}:${web.address().port}`
  const remove = async (from) => {
    const response = await fetch(origin + '/_web/connectors/example.sample', {
      method: 'DELETE',
      headers: { Origin: from },
    })
    return { status: response.status, installed: installed.has('example.sample') }
  }

  assert.deepEqual(
    [await remove(target), await remove(origin)],
    [
      { status: 403, installed: true },
      { status: 200, installed: false },
    ]
  )
})
