import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiServer } from '@openchatlab/http-routes/server'
import { configureInternalHttpServer } from '../internal-api/http'

test('external API shutdown and credentials are isolated from internal queries', async (t) => {
  await t.mock.module('./logger', { namedExports: { apiLogger: { error: () => {} } } })
  const { createServer } = await import('./server.js')
  const internal = createApiServer()
  configureInternalHttpServer(internal, { token: 'private-session', isDev: false, devOrigin: '' })
  internal.get('/_web/sessions', async () => ['local'])
  const external = createServer(() => 'public-api')
  external.get('/api/v1/sessions', async () => ['shared'])
  t.after(() => internal.close())
  const get = (app: typeof internal, url: string, token: string) =>
    app.inject({ url, headers: { authorization: 'Bearer ' + token } })
  assert.equal((await get(external, '/api/v1/sessions', 'private-session')).statusCode, 401)
  assert.equal((await get(internal, '/_web/sessions', 'public-api')).statusCode, 401)
  assert.equal((await get(external, '/_web/sessions', 'public-api')).statusCode, 404)
  assert.deepEqual((await get(external, '/api/v1/sessions', 'public-api')).json(), ['shared'])
  await external.close()
  assert.deepEqual((await get(internal, '/_web/sessions', 'private-session')).json(), ['local'])
})
