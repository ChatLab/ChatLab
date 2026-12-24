import { shell, BrowserWindow, nativeTheme } from 'electron'
import { notify, isRendererEntry, type RendererEntry } from '../ipc/bridge'
import { platform } from '@electron-toolkit/utils'
import { loadConfig } from '@openchatlab/config'
import { applyCurrentTitleBarOverlay, getTitleBarOverlayOptions, resetCurrentTitleBarOverlayColor } from './titlebar'
import { applyWindowsCloseBehavior } from './close-behavior'
import { ensureWindowsTray } from './windows-tray'
import { logger } from '../logger'

let currentMainWindow: BrowserWindow | null = null
let opening: Promise<void> | undefined

export function getMainWindow() {
  const win = currentMainWindow
  return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win : null
}

export interface MainWindowOptions extends RendererEntry {
  preloadPath: string
  isClosing: () => boolean
  canClose: () => boolean
  onCreate: (win: BrowserWindow) => void
  wake: () => void
  quit: () => void
  sessionEnd: () => void
}

export function openMainWindow(options: MainWindowOptions): Promise<void> {
  if (options.isClosing()) return Promise.resolve()
  if (opening) return opening
  const win = getMainWindow()
  if (win) {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    return Promise.resolve()
  }
  opening = createMainWindow(options).finally(() => {
    opening = undefined
  })
  return opening
}

async function createMainWindow(options: MainWindowOptions) {
  const windowOptions: Electron.BrowserWindowConstructorOptions = {
    width: 1180,
    height: 752,
    minWidth: 1180,
    minHeight: 752,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: options.preloadPath,
      sandbox: false,
      devTools: true,
      zoomFactor: loadConfig().desktop.ui_scale,
    },
  }

  if (platform.isMacOS) {
    windowOptions.titleBarStyle = 'hiddenInset'
  } else if (platform.isWindows) {
    windowOptions.titleBarStyle = 'hidden'
    const isDark = nativeTheme.shouldUseDarkColors
    windowOptions.titleBarOverlay = getTitleBarOverlayOptions(isDark)
    windowOptions.backgroundColor = isDark ? '#111827' : '#f9fafb'
  } else {
    windowOptions.frame = false
  }

  const win = new BrowserWindow(windowOptions)
  currentMainWindow = win

  const current = () => getMainWindow() === win && !options.isClosing()
  const onTheme = () => {
    if (!current()) return
    resetCurrentTitleBarOverlayColor()
    applyCurrentTitleBarOverlay(win, nativeTheme.shouldUseDarkColors)
  }
  win.once('closed', () => {
    nativeTheme.off('updated', onTheme)
    if (currentMainWindow === win) {
      currentMainWindow = null
      resetCurrentTitleBarOverlayColor()
    }
  })
  win.once('ready-to-show', () => {
    if (!current()) return
    win.show()
    if (platform.isWindows) {
      applyCurrentTitleBarOverlay(win, nativeTheme.shouldUseDarkColors)
      nativeTheme.on('updated', onTheme)
    }
  })
  win.webContents.on('will-navigate', (event) => {
    if (!isRendererEntry(event.url, options)) event.preventDefault()
  })
  win.webContents.on('will-redirect', (event) => {
    if (event.isMainFrame && !isRendererEntry(event.url, options)) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (current() && URL.canParse(url) && ['https:', 'http:'].includes(new URL(url).protocol)) {
      void shell.openExternal(url).catch((error) => logger.error('Failed to open link', error))
    }
    return { action: 'deny' }
  })
  win.webContents.on('did-finish-load', () => {
    if (!current()) return
    win.webContents.setZoomFactor(loadConfig().desktop.ui_scale)
  })
  win.on('maximize', () => {
    if (current()) notify(win.webContents, 'windowState', true)
  })
  win.on('unmaximize', () => {
    if (current()) notify(win.webContents, 'windowState', false)
  })
  win.on('session-end', options.sessionEnd)
  win.on('close', (event) => {
    if (options.canClose()) return
    event.preventDefault()
    if (!current()) return
    if (platform.isMacOS) win.hide()
    else if (platform.isWindows) {
      applyWindowsCloseBehavior({
        readPreference: () => loadConfig().desktop.close_behavior,
        enterBackground: () => {
          ensureWindowsTray(options.wake, options.quit)
          win.hide()
        },
        quit: options.quit,
        onError: (error) => logger.error('Failed to handle Windows close request', error),
      })
    } else options.quit()
  })

  options.onCreate(win)
  if (options.devUrl) {
    if (!isRendererEntry(options.devUrl, options)) throw new Error('Invalid renderer entry')
    await win.loadURL(options.devUrl)
  } else {
    await win.loadFile(options.rendererHtmlPath)
  }
}
