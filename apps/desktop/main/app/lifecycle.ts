import { notify, type DesktopIpc } from '../ipc/bridge'
import { randomUUID } from 'node:crypto'
import type { BrowserWindow, IpcMainEvent, WebFrameMain } from 'electron'

export type ExitReason = 'quit' | 'restart' | 'install'

interface ExitActions {
  confirm: () => Promise<boolean>
  prepare: () => Promise<void>
  finish: (reason: ExitReason) => void
  failed: (error: unknown) => void
}

export function createLifecycle(actions: ExitActions) {
  let pending: Promise<boolean> | undefined
  let closing = false
  let allowed = false

  async function exit(reason: ExitReason) {
    try {
      if (!(await actions.confirm())) return false
      closing = true
      await actions.prepare()
      allowed = true
      actions.finish(reason)
      return true
    } catch (error) {
      actions.failed(error)
      return false
    } finally {
      if (!closing) pending = undefined
    }
  }
  function request(reason: ExitReason) {
    return (pending ??= exit(reason))
  }
  return {
    request,
    isClosing: () => closing,
    canClose: () => allowed,
    sessionEnd() {
      closing = true
      allowed = true
    },
    beforeQuit(event: { preventDefault: () => void }) {
      if (allowed) return
      event.preventDefault()
      void request('quit')
    },
  }
}

// Only the page that registered the preference listener can acknowledge this exit.
export function registerExitIpc(
  ipc: DesktopIpc,
  getWindow: () => BrowserWindow | null,
  interactive: (ready: boolean) => void
) {
  let ready: WebFrameMain | null = null
  ipc.on('app:preferencesReady', (event) => {
    if (event.senderFrame === getWindow()?.webContents.mainFrame) ready = event.senderFrame
  })
  ipc.on('app:interactive', (event, value) => {
    if (event.senderFrame === getWindow()?.webContents.mainFrame) interactive(value === true)
  })
  return async function flush() {
    const win = getWindow()
    const frame = ready
    if (
      !win ||
      !frame ||
      frame !== win.webContents.mainFrame ||
      win.webContents.isCrashed() ||
      win.webContents.isLoadingMainFrame()
    )
      return false
    const id = randomUUID()
    return new Promise<boolean>((resolve) => {
      const finish = (saved = false) => {
        clearTimeout(timer)
        unsubscribe()
        win.off('closed', cancel)
        resolve(saved)
      }
      const cancel = () => finish()
      function ack(event: IpcMainEvent, key: string, saved: boolean) {
        if (key === id && event.senderFrame === frame && frame === getWindow()?.webContents.mainFrame)
          finish(saved === true)
      }
      const timer = setTimeout(cancel, 1500)
      const unsubscribe = ipc.on('app:preferencesFlushed', ack)
      win.once('closed', cancel)
      try {
        notify(frame, 'app:prepareExit', id)
      } catch {
        cancel()
      }
    })
  }
}
