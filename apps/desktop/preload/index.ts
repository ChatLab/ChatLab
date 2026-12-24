/**
 * Electron Preload Script
 * 将主进程 API 暴露给渲染进程
 */
import { contextBridge } from 'electron'

// 从拆分的模块导入 API
import { extendedApi } from './apis/core'
import { chatApi } from './apis/chat'
import { aiApi } from './apis/ai'
import { networkApi, cacheApi } from './apis/utils'
import { apiServerApi } from './apis/api-server'
import { internalApi } from './apis/internal-api'
import { securityApi } from './apis/security'

const bridge = { api: extendedApi, chatApi, aiApi, cacheApi, networkApi, apiServerApi, internalApi, securityApi }
export type DesktopBridge = typeof bridge
if (process.contextIsolated) {
  for (const [key, api] of Object.entries(bridge)) contextBridge.exposeInMainWorld(key, api)
} else {
  Object.assign(window, bridge)
}
