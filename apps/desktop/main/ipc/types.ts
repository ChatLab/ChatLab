/**
 * IPC 处理器共享类型
 */

import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

/**
 * IPC 处理器注册上下文
 */
export interface IpcContext {
  /** 主窗口 */
  getWindow: () => BrowserWindow | null
  requestExit: (reason: 'quit' | 'restart') => Promise<boolean>
  handleTask: typeof import('electron').ipcMain.handle
}

// A navigation can replace the page while its import is still writing.
export function replyToPage(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame
  return (channel: string, ...args: unknown[]) => {
    if (
      !frame ||
      frame.isDestroyed() ||
      frame.detached ||
      event.sender.isDestroyed() ||
      event.sender.mainFrame !== frame
    )
      return
    frame.send(channel, ...args)
  }
}
