/**
 * 网络设置 IPC 处理器
 * 处理代理配置的读取、保存和测试
 */

import type { IpcContext } from './types'
import {
  loadProxyConfig,
  saveProxyConfig,
  testProxyConnection,
  validateProxyUrl,
  type ProxyConfig,
} from '../network/proxy'

/**
 * 注册网络设置相关的 IPC 处理器
 */
export function registerNetworkHandlers(ctx: IpcContext): void {
  console.log('[IpcMain] Registering network handlers...')

  /**
   * 获取代理配置
   */
  ctx.handle('network:getProxyConfig', (): ProxyConfig => {
    return loadProxyConfig()
  })

  /**
   * 保存代理配置
   */
  ctx.handle(
    'network:saveProxyConfig',
    async (_event, config: ProxyConfig): Promise<{ success: boolean; error?: string }> => {
      try {
        // 如果是手动模式且填写了 URL，验证 URL 格式
        if (!config || !['off', 'system', 'manual'].includes(config.mode) || typeof config.url !== 'string')
          return { success: false, error: 'Invalid proxy configuration' }
        if (config.mode === 'manual' && config.url) {
          const validation = validateProxyUrl(config.url)
          if (!validation.valid) {
            return { success: false, error: validation.error }
          }
        }

        await saveProxyConfig(config)
        return { success: true }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        return { success: false, error: `保存配置失败: ${errorMessage}` }
      }
    }
  )

  /**
   * 测试代理连接
   */
  ctx.handle(
    'network:testProxyConnection',
    async (_event, proxyUrl: string): Promise<{ success: boolean; error?: string }> => {
      return testProxyConnection(proxyUrl)
    }
  )

  console.log('[IpcMain] Network handlers registered')
}
