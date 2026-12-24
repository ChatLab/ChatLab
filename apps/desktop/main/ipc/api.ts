import type { DesktopIpc } from '../ipc/bridge'
import type { ExternalApi } from '../api'

export function registerApiHandlers(ctx: DesktopIpc, apiServer: ExternalApi): void {
  const { configManager } = apiServer
  ctx.handle('api:getConfig', () => {
    const config = configManager.load()
    return {
      enabled: config.enabled,
      port: config.port,
      token: config.token,
      createdAt: config.createdAt,
    }
  })

  ctx.handle('api:getStatus', () => {
    return apiServer.getStatus()
  })

  ctx.handle('api:setEnabled', async (_event, enabled: boolean) => {
    if (typeof enabled !== 'boolean') throw new TypeError('Invalid enabled setting')
    return apiServer.setEnabled(enabled)
  })

  ctx.handle('api:setPort', async (_event, port: number) => {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new RangeError('Invalid port')
    return apiServer.setPort(port)
  })

  ctx.handle('api:regenerateToken', () => {
    return configManager.regenerateToken()
  })
}
