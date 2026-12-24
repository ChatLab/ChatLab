import type { DesktopIpc } from '../ipc/bridge'
import { randomBytes } from 'node:crypto'
import { app } from 'electron'
import { appLogger } from '@openchatlab/node-runtime'
import multipart from '@fastify/multipart'
import {
  annualSummaryNodePlugin,
  registerSharedRoutes,
  registerAutomationRoutes,
  timeInvestmentNodePlugin,
} from '@openchatlab/http-routes'
import { createApiServer } from '@openchatlab/http-routes/server'
import type { HttpRouteContext } from '@openchatlab/http-routes'
import { configureInternalHttpServer } from './http'

import type { InternalEndpoint } from '../../shared/ipc'

export async function startInternalServer(ctx: HttpRouteContext, isClosing: () => boolean) {
  const token = `int_${randomBytes(32).toString('hex')}`
  const newServer = createApiServer({
    onUnhandledError: (request, error) => {
      appLogger.error('http', `${request.method} ${request.url} -> 500`, error)
    },
  })

  try {
    await newServer.register(multipart, { limits: { fileSize: 1024 * 1024 * 1024 } })
    configureInternalHttpServer(newServer, {
      token,
      isDev: !app.isPackaged,
      devOrigin: process.env.ELECTRON_RENDERER_URL || 'http://localhost:13100',
    })

    newServer.addHook('onRequest', async (request, reply) => {
      if (isClosing() && !request.url.startsWith('/_web/preferences') && request.url !== '/_web/ai/agent/abort') {
        return reply.code(503).send({ error: 'Desktop is closing' })
      }
    })
    registerSharedRoutes(newServer, ctx, {
      requireAi: true,
      nodePlugins: [annualSummaryNodePlugin, timeInvestmentNodePlugin],
    })
    registerAutomationRoutes(newServer, ctx)

    await newServer.listen({ port: 0, host: '127.0.0.1' })

    const address = newServer.server.address()
    const port = typeof address === 'object' && address ? address.port : 0

    const endpoint = { baseUrl: `http://127.0.0.1:${port}`, token }
    return { endpoint, close: () => newServer.close() }
  } catch (error) {
    await newServer.close().catch((failure) => appLogger.error('http', 'Failed to close internal server', failure))
    throw error
  }
}

export function registerInternalApiIpc(ctx: DesktopIpc, endpoint: InternalEndpoint) {
  ctx.handle('internal-api:getEndpoint', () => endpoint)
}
