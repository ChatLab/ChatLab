/**
 * IPC 处理器共享类型
 */

import { notify, type DesktopIpc } from './bridge'
import type { Notifications } from '../../shared/ipc'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'

/**
 * IPC 处理器注册上下文
 */
export interface IpcContext extends DesktopIpc {
  /** 主窗口 */
  getWindow: () => BrowserWindow | null
  requestExit: (reason: 'quit' | 'restart') => Promise<boolean>
  handleTask: DesktopIpc['handle']
}

// A navigation can replace the page while its import is still writing.
export function replyToPage(event: IpcMainInvokeEvent) {
  const frame = event.senderFrame
  return <K extends keyof Notifications>(channel: K, ...args: Notifications[K]) => {
    if (
      !frame ||
      frame.isDestroyed() ||
      frame.detached ||
      event.sender.isDestroyed() ||
      event.sender.mainFrame !== frame
    )
      return
    notify(frame, channel, ...args)
  }
}
