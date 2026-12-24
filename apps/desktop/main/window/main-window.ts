import { shell, BrowserWindow, nativeTheme } from 'electron'
import { is, platform } from '@electron-toolkit/utils'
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

export interface MainWindowOptions {
  preloadPath: string
  rendererHtmlPath: string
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

  let started: ReturnType<typeof setTimeout> | undefined
  const current = () => getMainWindow() === win && !options.isClosing()
  const onTheme = () => {
    if (!current()) return
    resetCurrentTitleBarOverlayColor()
    applyCurrentTitleBarOverlay(win, nativeTheme.shouldUseDarkColors)
  }
  win.once('closed', () => {
    clearTimeout(started)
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('did-finish-load', () => {
    if (!current()) return
    win.webContents.setZoomFactor(loadConfig().desktop.ui_scale)
    clearTimeout(started)
    started = setTimeout(() => {
      if (current()) win.webContents.send('app-started')
    }, 500)
  })
  win.on('maximize', () => {
    if (current()) win.webContents.send('windowState', true)
  })
  win.on('unmaximize', () => {
    if (current()) win.webContents.send('windowState', false)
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
  if (is.dev && process.env.ELECTRON_RENDERER_URL) {
    await win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    await win.loadFile(options.rendererHtmlPath)
  }
}
