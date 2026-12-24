/**
 * IPC 主入口文件
 * 模块化结构，各功能模块位于 ./ipc/ 目录下
 */
import { ipcMain, type BrowserWindow } from 'electron'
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
import type { DesktopRuntime } from '../app/runtime'

export default function mainIpcMain(win: BrowserWindow, { api, tasks }: DesktopRuntime) {
  const context: IpcContext = {
    win,
    handleTask(channel, handler) {
      ipcMain.handle(channel, (event, ...args) => tasks.run(async () => handler(event, ...args)))
    },
  }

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
