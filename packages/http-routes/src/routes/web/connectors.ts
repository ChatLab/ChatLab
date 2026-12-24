import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import {
  ConnectorError,
  createChatLabTempDir,
  removeChatLabTempDir,
  appLogger,
  type ConnectorSyncProvider,
} from '@openchatlab/node-runtime'
import type { AutomationRouteContext } from '../../context/automation'

const loopback = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '::ffff:127.0.0.1'])
// An authenticated remote CLI Web client must not be able to install native code.
function local(request: FastifyRequest, host?: string) {
  if (!loopback.has(request.ip) || request.headers['x-forwarded-for'] || request.headers.forwarded) return false
  if (!host) return true // Desktop additionally authenticates each request with its internal bearer.
  const origin = request.headers.origin
  return (
    loopback.has(host) &&
    (!origin || (URL.canParse(origin) && new URL(origin).host === request.headers.host)) &&
    request.headers['sec-fetch-site'] !== 'cross-site'
  )
}

async function handle(reply: FastifyReply, run: () => Promise<unknown>) {
  try {
    return await run()
  } catch (error) {
    const code = error instanceof ConnectorError ? error.code : 'CONNECTOR_FAILED'
    appLogger.warn('connector', 'Connector request failed: ' + code)
    return reply.code(400).send({ error: code })
  }
}

interface Upload {
  file(options: {
    limits: { fileSize: number; files: number }
  }): Promise<{ filename: string; file: Readable & { truncated: boolean } } | undefined>
}

export function registerConnectorRoutes(
  server: FastifyInstance,
  automation: AutomationRouteContext,
  provider: ConnectorSyncProvider
) {
  const { registry } = provider
  const { dsManager, pullEngine, serverInfo } = automation
  const base = '/_web/connectors'
  server.get(base, async (request, reply) =>
    handle(reply, async () => ({ connectors: registry.list(), canInstall: local(request, serverInfo?.host) }))
  )
  for (const operation of ['preview', 'install']) {
    server.post<{ Querystring: { checksum?: string } }>(base + '/' + operation, async (request, reply) => {
      if (!local(request, serverInfo?.host) || request.headers['x-chatlab-connector'] !== '1')
        return reply.code(403).send({ error: 'LOCAL_ONLY' })
      return handle(reply, async () => {
        const { checksum } = request.query
        if (operation === 'install' && !checksum) throw new ConnectorError('CONFIRMATION_REQUIRED')
        const data = await (request as unknown as Upload).file({ limits: { fileSize: 256 * 1024 * 1024, files: 1 } })
        if (!data || !data.filename.toLowerCase().endsWith('.clb-plugin')) {
          data?.file.resume()
          throw new ConnectorError('INVALID_PACKAGE')
        }
        const dir = createChatLabTempDir('connectors', 'upload-')
        try {
          const file = path.join(dir, 'local.clb-plugin')
          await pipeline(data.file, fs.createWriteStream(file, { flags: 'wx', mode: 0o600 }))
          if (data.file.truncated) throw new ConnectorError('INVALID_PACKAGE')
          if (operation === 'preview') return await registry.preview(file)
          const sources = dsManager.loadAll()
          const installed = await registry.install(file, checksum!)
          for (const source of sources) {
            if (source.connectorId === installed.id) automation.reloadTimer?.(source.id, true)
          }
          return installed
        } finally {
          removeChatLabTempDir(dir, 'connectors')
        }
      })
    })
  }

  type Params = { id: string }
  type Body = {
    flowId: string
    allowRun?: boolean
    input?: unknown
    sourceId?: string
    keyword?: string
    cursor?: string
    type?: 'group' | 'private' | 'all'
    mode?: 'once' | 'manual' | 'scheduled'
    name?: string
    intervalMinutes?: number
    ids?: string[]
  }
  server.post<{ Params: Params & { action: string }; Body: Body }>(base + '/:id/:action', async (request, reply) => {
    const { id, action } = request.params
    const body = request.body
    if (!body || typeof body !== 'object' || !request.headers['content-type']?.startsWith('application/json'))
      return reply.code(400).send({ error: 'CONFIG_INVALID' })
    if (action === 'start' && body.allowRun !== true) return reply.code(403).send({ error: 'CONFIRMATION_REQUIRED' })
    return handle(reply, async () => {
      const { flowId } = body
      switch (action) {
        case 'start':
          return provider.start(id)
        case 'step':
          return provider.advance(id, flowId, body.input)
        case 'cancel':
          await provider.cancel(id, flowId)
          return { success: true }
        case 'sessions': {
          if (!body.sourceId && typeof flowId !== 'string') throw new ConnectorError('CONFIG_INVALID')
          if (body.type !== undefined && !['all', 'private', 'group'].includes(body.type))
            throw new ConnectorError('CONFIG_INVALID')
          const query = {
            keyword: typeof body.keyword === 'string' ? body.keyword : undefined,
            cursor: typeof body.cursor === 'string' ? body.cursor : undefined,
            limit: 100,
            type: body.type,
          }
          if (!body.sourceId) return provider.sessions(id, flowId, query)
          const source = dsManager.get(body.sourceId)
          if (!source?.accountKey || source.connectorId !== id) throw new ConnectorError('CONFIG_INVALID')
          return provider.sessions(id, { id: source.id, connectorId: id, accountKey: source.accountKey }, query)
        }
        case 'connect': {
          const { mode, intervalMinutes = 15 } = body
          if (
            (mode !== 'manual' && mode !== 'once' && mode !== 'scheduled') ||
            !Number.isSafeInteger(intervalMinutes) ||
            intervalMinutes < 1 ||
            intervalMinutes > 1440
          )
            throw new ConnectorError('CONFIG_INVALID')
          const once = mode === 'once'
          const ds = provider.connect(id, flowId, body.ids, once, (accountKey, sessions) => {
            if (!once && dsManager.loadAll().some((s) => s.connectorId === id && s.accountKey === accountKey))
              throw new ConnectorError('ALREADY_CONNECTED')
            return dsManager.addConnector(
              {
                name: typeof body.name === 'string' ? body.name.trim() : accountKey,
                connectorId: id,
                accountKey,
                syncMode: mode === 'scheduled' ? 'scheduled' : 'manual',
                intervalMinutes,
              },
              { id: flowId, sessions, once }
            )
          })
          if (once) {
            let success = false
            try {
              const result = await pullEngine.triggerPullAll(ds.id)
              success = result.success
              return result
            } finally {
              try {
                dsManager.delete(ds.id)
              } finally {
                await provider.finishOnce(id, flowId, success)
              }
            }
          }
          automation.reloadTimer?.(ds.id, true)
          void pullEngine
            .triggerAddedSessions(ds.id, ds.sessions)
            .catch((error) => appLogger.error('connector', 'Initial sync failed', error))
          return ds
        }
        default:
          return reply.code(404).send({ error: 'NOT_FOUND' })
      }
    })
  })
  server.delete<{ Params: Params }>(base + '/:id', async (request, reply) => {
    if (!local(request, serverInfo?.host)) return reply.code(403).send({ error: 'LOCAL_ONLY' })
    const { id } = request.params
    return handle(reply, async () => {
      const sources = dsManager.loadAll().filter((s) => s.connectorId === id && !!s.accountKey)
      await provider.stopSetup(id)
      for (const source of sources) {
        automation.stopTimer?.(source.id)
        await pullEngine.cancelConnectorPulls(source.id)
      }
      try {
        await registry.uninstall(id)
      } catch (error) {
        for (const source of sources) automation.reloadTimer?.(source.id, true)
        throw error
      }
      return { success: true }
    })
  })
}
