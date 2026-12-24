import type { BrowserWindow, IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents, WebFrameMain } from 'electron'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import type { Requests, Commands, Notifications, ResponseOf } from '../../shared/ipc'

export interface RendererEntry {
  rendererHtmlPath: string
  devUrl?: string
}

export function isRendererEntry(raw: string, entry: RendererEntry) {
  try {
    const url = new URL(raw)
    url.hash = ''
    if (entry.devUrl) {
      const dev = new URL(entry.devUrl)
      dev.hash = ''
      return (dev.protocol === 'http:' || dev.protocol === 'https:') && url.href === dev.href
    }
    return (
      url.protocol === 'file:' &&
      !url.host &&
      !url.search &&
      resolve(fileURLToPath(url)) === resolve(entry.rendererHtmlPath)
    )
  } catch {
    return false
  }
}

type Handler<K extends keyof Requests> = (
  event: IpcMainInvokeEvent,
  ...args: Parameters<Requests[K]>
) => ResponseOf<K> | Promise<ResponseOf<K>>

export function createDesktopIpc(ipc: IpcMain, getWindow: () => BrowserWindow | null, entry: RendererEntry) {
  function accepts(event: IpcMainEvent | IpcMainInvokeEvent) {
    const win = getWindow()
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.sender.isDestroyed()) return false
    const frame = event.senderFrame
    return (
      !!frame &&
      !frame.isDestroyed() &&
      !frame.detached &&
      frame === event.sender.mainFrame &&
      isRendererEntry(frame.url, entry)
    )
  }
  return {
    handle<K extends keyof Requests>(channel: K, handler: Handler<K>) {
      ipc.handle(channel, (event, ...args: Parameters<Requests[K]>) => {
        if (!accepts(event)) throw new Error('Untrusted IPC sender')
        return handler(event, ...args)
      })
    },
    on<K extends keyof Commands>(channel: K, listener: (event: IpcMainEvent, ...args: Commands[K]) => void) {
      const handler = (event: IpcMainEvent, ...args: Commands[K]) => {
        if (accepts(event)) listener(event, ...args)
      }
      ipc.on(channel, handler)
      return () => {
        ipc.off(channel, handler)
      }
    },
  }
}
export type DesktopIpc = ReturnType<typeof createDesktopIpc>
export function notify<K extends keyof Notifications>(
  target: WebContents | WebFrameMain,
  channel: K,
  ...args: Notifications[K]
) {
  target.send(channel, ...args)
}
