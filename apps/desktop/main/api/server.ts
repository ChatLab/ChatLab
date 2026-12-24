/**
 * ChatLab API — Fastify server instance
 */

import type { FastifyInstance } from 'fastify'
import { createBearerAuthHook } from '@openchatlab/http-routes/auth'
import { createApiServer } from '@openchatlab/http-routes/server'
import { apiLogger } from './logger'

export function createServer(getToken: () => string): FastifyInstance {
  return createApiServer({
    authHook: createBearerAuthHook({
      getToken,
      allowMissingToken: false,
    }),
    onUnhandledError: (request, error) => apiLogger.error(`${request.method} ${request.url} -> 500`, error),
  })
}
