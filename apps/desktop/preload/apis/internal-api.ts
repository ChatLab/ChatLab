/**
 * Internal API Server endpoint — Preload API
 *
 * Exposes the Internal Server's baseUrl and ephemeral token to the Renderer.
 * Token is held in memory only (never persisted to localStorage/sessionStorage).
 */

import { ipcRenderer } from 'electron'

export interface InternalEndpoint {
  baseUrl: string
  token: string
}

export const internalApi = {
  setInteractive: (interactive: boolean) => ipcRenderer.send('app:interactive', interactive),
  onPrepareExit(flush: () => Promise<boolean>) {
    const handler = async (_event: Electron.IpcRendererEvent, id: string) => {
      let saved = false
      try {
        saved = await flush()
      } catch {
        saved = false
      } finally {
        ipcRenderer.send('app:preferencesFlushed', id, saved)
      }
    }
    ipcRenderer.on('app:prepareExit', handler)
    ipcRenderer.send('app:preferencesReady')
    return () => {
      ipcRenderer.removeListener('app:prepareExit', handler)
    }
  },
  getEndpoint: (): Promise<InternalEndpoint | null> => ipcRenderer.invoke('internal-api:getEndpoint'),
}
