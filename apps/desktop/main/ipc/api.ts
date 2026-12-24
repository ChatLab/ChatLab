import { ipcMain } from 'electron'
import type { ExternalApi } from '../api'

export function registerApiHandlers(apiServer: ExternalApi): void {
  const { configManager } = apiServer
  ipcMain.handle('api:getConfig', () => {
    const config = configManager.load()
    return {
      enabled: config.enabled,
      port: config.port,
      token: config.token,
      createdAt: config.createdAt,
    }
  })

  ipcMain.handle('api:getStatus', () => {
    return apiServer.getStatus()
  })

  ipcMain.handle('api:setEnabled', async (_event, enabled: boolean) => {
    return apiServer.setEnabled(enabled)
  })

  ipcMain.handle('api:setPort', async (_event, port: number) => {
    return apiServer.setPort(port)
  })

  ipcMain.handle('api:regenerateToken', () => {
    return configManager.regenerateToken()
  })

  ipcMain.handle('api:updateConfig', (_event, partial: Record<string, unknown>) => {
    return configManager.update(partial as any)
  })
}
