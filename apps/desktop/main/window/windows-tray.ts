import { app, Menu, Tray } from 'electron'
import { join } from 'path'
import { t } from '../i18n'

let tray: Tray | null = null

export function ensureWindowsTray(restore: () => void, onQuit: () => void): void {
  if (!tray) {
    tray = new Tray(resolveTrayIconPath())
    tray.setToolTip('ChatLab')
    tray.on('click', restore)
  }
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t('windowsTray.showApp'), click: restore },
      { type: 'separator' },
      { label: t('windowsTray.quitApp'), click: onQuit },
    ])
  )
}

export function destroyWindowsTray(): void {
  tray?.destroy()
  tray = null
}

function resolveTrayIconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'tray-icon.ico') : join(__dirname, '../../build/icon.ico')
}
