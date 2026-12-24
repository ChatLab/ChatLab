import { app, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { is, optimizer, platform } from '@electron-toolkit/utils'
import { registerUpdater, installUpdate } from './update/manager'
import mainIpcMain from './ipc'
import { registerInternalApiIpc } from './internal-api/server'
import { createDesktopRuntime, type DesktopRuntime } from './app/runtime'
import { getPathProvider } from './paths/provider'
import { initAnalytics } from './analytics'
import { logger } from './logger'
import { prepareDesktopRuntime } from './app/bootstrap'
import { openMainWindow, getMainWindow, type MainWindowOptions } from './window/main-window'
import { destroyWindowsTray } from './window/windows-tray'
import { initLockManager, cleanupLockManager, getLockState } from './security/lock-manager'

import { createLifecycle, registerExitIpc } from './app/lifecycle'
import { t } from './i18n'
import { createDesktopIpc, notify } from './ipc/bridge'

async function start() {
  const isTestMode = process.env.TEST_MODE === 'true'
  const e2eUserDataDir = process.env.CHATLAB_E2E_USER_DATA_DIR
  if (isTestMode && e2eUserDataDir) app.setPath('userData', e2eUserDataDir)
  if (!isTestMode && !app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  if (platform.isWindows) app.setAppUserModelId(app.getName())
  logger.info('Desktop app starting')
  if (!(await prepareDesktopRuntime(isTestMode))) return

  initAnalytics()
  let runtime: DesktopRuntime | undefined
  let creating: Promise<DesktopRuntime> | undefined
  const lifecycle = createLifecycle({
    async confirm() {
      const win = getMainWindow()
      if (!runtime?.hasWrites() || !win?.isVisible() || getLockState() === 'locked') return true
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        message: t('exit.waitMessage'),
        buttons: [t('exit.wait'), t('update.cancel')],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      return result.response === 0
    },
    async prepare() {
      updater.stop()
      if (!runtime && creating) await creating.catch(() => {})
      await runtime?.close()
    },
    finish(reason) {
      if (reason === 'install') {
        const win = getMainWindow()
        win?.hide()
        installUpdate()
        return
      }
      if (reason === 'restart') app.relaunch()
      app.quit()
    },
    failed(error) {
      logger.error('Failed to prepare exit', error)
      dialog.showErrorBox('ChatLab', t('exit.failed'))
      if (lifecycle.isClosing()) {
        lifecycle.sessionEnd()
        app.quit()
      }
    },
  })
  const updater = registerUpdater({
    getWindow: getMainWindow,
    canPrompt: () => !lifecycle.isClosing() && getLockState() === 'unlocked',
    install: () => lifecycle.request('install'),
  })

  const quit = () => {
    void lifecycle.request('quit')
  }
  const options: MainWindowOptions = {
    preloadPath: join(__dirname, '../preload/index.js'),
    rendererHtmlPath: join(__dirname, '../../out/renderer/index.html'),
    devUrl: is.dev ? process.env.ELECTRON_RENDERER_URL : undefined,
    isClosing: lifecycle.isClosing,
    canClose: lifecycle.canClose,
    onCreate: updater.bind,
    sessionEnd: lifecycle.sessionEnd,
    wake,
    quit,
  }
  const ipc = createDesktopIpc(ipcMain, getMainWindow, options)
  const flush = registerExitIpc(ipc, getMainWindow, updater.setInteractive)
  function wake() {
    if (runtime) void openMainWindow(options).catch(fail)
  }
  function fail(error: unknown) {
    if (lifecycle.isClosing()) return
    logger.error('Failed to start desktop', error)
    dialog.showErrorBox('ChatLab', error instanceof Error ? error.message : String(error))
    quit()
  }
  app.on('before-quit', lifecycle.beforeQuit)
  app.on('will-quit', () => {
    destroyWindowsTray()
    cleanupLockManager()
  })
  app.on('browser-window-created', (_, win) => optimizer.watchWindowShortcuts(win))
  app.on('second-instance', wake)
  app.on('activate', wake)
  app.on('window-all-closed', () => {
    if (!platform.isMacOS && !lifecycle.isClosing()) quit()
  })
  app.on('render-process-gone', (_, contents, details) => {
    if (details.reason === 'crashed' && !lifecycle.isClosing() && getMainWindow()?.webContents === contents)
      contents.reload()
  })
  try {
    creating = createDesktopRuntime(getPathProvider(), async () => {
      if (!(await flush())) logger.warn('Could not confirm renderer preference saves')
    })
    runtime = await creating
    if (lifecycle.isClosing()) return
    registerInternalApiIpc(ipc, runtime.endpoint)
    mainIpcMain(ipc, runtime, lifecycle.request)
    initLockManager(getMainWindow)
    await openMainWindow(options)
  } catch (error) {
    fail(error)
    return
  }
  if (lifecycle.isClosing()) return
  void runtime
    .startBackground()
    .then((error) => {
      const win = getMainWindow()
      if (win && error && !lifecycle.isClosing()) notify(win.webContents, 'api:startupError', { error })
    })
    .catch((error) => logger.error('Failed to start background services', error))
  try {
    updater.start()
  } catch (error) {
    logger.error('Failed to initialize updater', error)
  }
}

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error)
  logger.error(
    `Uncaught Exception: ${error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error)}`
  )
  process.exit(1)
})

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason)
  logger.error(
    `Unhandled Rejection: ${reason instanceof Error ? `${reason.message}\n${reason.stack ?? ''}` : String(reason)}`
  )
  process.exit(1)
})

void start().catch((error) => {
  logger.error('Desktop initialization failed', error)
  dialog.showErrorBox('ChatLab', error instanceof Error ? error.message : String(error))
  app.quit()
})
