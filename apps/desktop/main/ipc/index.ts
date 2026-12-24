/**
 * IPC 主入口文件
 * 模块化结构，各功能模块位于 ./ipc/ 目录下
 */
import { BrowserWindow } from 'electron'
import type { IpcContext } from './types'

// 导入各功能模块
import { registerWindowHandlers } from './window'
import { registerChatHandlers } from './chat'
import { registerAIHandlers } from './ai'
import { registerMessagesHandlers } from './messages'
import { registerCacheHandlers } from './cache'
import { registerNetworkHandlers } from './network'
import { registerAnalyticsHandlers } from '../analytics'
import { registerApiHandlers } from './api'
import { registerDemoHandlers } from './demo'
import { registerSecurityHandlers } from './security'
import type { ExternalApi } from '../api'

export default function mainIpcMain(win: BrowserWindow, api: ExternalApi) {
  const context: IpcContext = { win }

  // 注册各模块的处理器
  registerWindowHandlers(context)
  registerChatHandlers(context)
  registerAIHandlers(context)
  registerMessagesHandlers(context)
  registerCacheHandlers(context)
  registerNetworkHandlers(context)
  registerAnalyticsHandlers()
  registerApiHandlers(api)
  registerDemoHandlers(context)
  registerSecurityHandlers(context)
}
