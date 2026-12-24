import { ipcRenderer, type IpcRendererEvent } from 'electron'
import type { Requests, Commands, Notifications, ResponseOf } from '../shared/ipc'

export function request<K extends keyof Requests>(channel: K) {
  return (...args: Parameters<Requests[K]>): Promise<ResponseOf<K>> => ipcRenderer.invoke(channel, ...args)
}
export function send<K extends keyof Commands>(channel: K, ...args: Commands[K]) {
  ipcRenderer.send(channel, ...args)
}
export function subscribe<K extends keyof Notifications>(channel: K, callback: (...args: Notifications[K]) => void) {
  const handler = (_event: IpcRendererEvent, ...args: Notifications[K]) => callback(...args)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

export function listen<K extends keyof Notifications>(channel: K) {
  return (callback: (...args: Notifications[K]) => void) => subscribe(channel, callback)
}
