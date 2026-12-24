import { dialog, app, shell, autoUpdater as nativeUpdater, type BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { isRuntimeVersionAtLeast } from '@openchatlab/node-runtime/data-dir-compat'
import { logger } from '../logger'
import { t } from '../i18n'
import type { DesktopUpdateRequirement } from '../runtime/compat'
import {
  cancelUpdateFallback,
  configureUpdateProxy,
  handleUpdateError,
  isUpdateNetworkError,
  resetToDefaultSource,
  switchToGitHubUpdateSource,
} from './source'

const OFFICIAL_RELEASES_URL = 'https://github.com/ChatLab/ChatLab/releases'

let isFirstShow = true
let isManualCheck = false

// quitAndInstall returns void. Keep listening while the native updater fetches
// the package on macOS, even after the last window has already closed.
export function installUpdate(requiredVersion?: string) {
  let failed = false
  const onNativeQuit = () => logger.info('[Update] Native updater requested exit')
  const onError = (error: unknown) => {
    if (failed) return
    failed = true
    logger.error('[Update] Installation handoff failed', error)
    void (requiredVersion ? showRequiredUpdateFailure(requiredVersion) : showInstallFailure()).catch((failure) => {
      logger.error('[Update] Failed to show recovery dialog', failure)
      app.quit()
    })
  }
  cancelUpdateFallback()
  autoUpdater.off('error', handleUpdateError)
  autoUpdater.on('error', onError)
  nativeUpdater.once('before-quit-for-update', onNativeQuit)
  app.once('will-quit', () => {
    nativeUpdater.off('before-quit-for-update', onNativeQuit)
    autoUpdater.off('error', onError)
  })
  try {
    autoUpdater.quitAndInstall(true, true)
  } catch (error) {
    onError(error)
  }
}

async function showInstallFailure() {
  const result = await dialog.showMessageBox({
    type: 'error',
    title: t('update.requiredUpdateFailedTitle'),
    message: t('update.installFailed'),
    buttons: [t('update.restart'), t('update.quit')],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  })
  if (result.response === 0) app.relaunch()
  app.quit()
}

export async function recoverRequiredDesktopUpdate(requirement: DesktopUpdateRequirement): Promise<void> {
  configureUpdater()
  configureUpdateProxy()
  resetToDefaultSource()

  const prompt = await dialog.showMessageBox({
    title: t('update.requiredTitle'),
    message: t('update.requiredMessage', {
      currentVersion: requirement.currentVersion,
      minRuntimeVersion: requirement.minRuntimeVersion,
    }),
    detail: t('update.requiredDetail', {
      minRuntimeVersion: requirement.minRuntimeVersion,
      userDataDir: requirement.userDataDir,
    }),
    buttons: [t('update.updateNow'), t('update.openDownloadPage'), t('update.quit')],
    defaultId: 0,
    cancelId: 2,
    type: 'warning',
    noLink: true,
  })

  if (prompt.response === 1) {
    await openOfficialReleasesAndQuit()
    return
  }
  if (prompt.response !== 0) {
    app.quit()
    return
  }

  const logUpdaterError = (error: Error): void => {
    logger.error('[Update] Required desktop update error', error)
  }
  autoUpdater.on('error', logUpdaterError)

  try {
    const update = await checkRequiredUpdateWithFallback()
    if (
      !update?.isUpdateAvailable ||
      !isRuntimeVersionAtLeast(update.updateInfo.version, requirement.minRuntimeVersion)
    ) {
      throw new Error(
        `No compatible desktop update is available (required ${requirement.minRuntimeVersion}, received ${update?.updateInfo.version ?? 'none'}).`
      )
    }

    await autoUpdater.downloadUpdate(update.cancellationToken)
    installUpdate(requirement.minRuntimeVersion)
  } catch (error) {
    logger.error('[Update] Failed to recover from an incompatible data directory', error)
    await showRequiredUpdateFailure(requirement.minRuntimeVersion)
  } finally {
    autoUpdater.off('error', logUpdaterError)
  }
}

export function registerUpdater(options: {
  getWindow: () => BrowserWindow | null
  canPrompt: () => boolean
  install: () => Promise<boolean>
}) {
  configureUpdater()
  let interactive = false
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let downloading = false
  let pending: { kind: 'available' | 'install'; version: string } | undefined
  let showing: BrowserWindow | undefined

  function download() {
    if (stopped || downloading) return
    downloading = true
    void autoUpdater
      .downloadUpdate()
      .catch((error) => logger.error('[Update] Download failed', error))
      .finally(() => {
        downloading = false
      })
  }

  function showPending() {
    const win = options.getWindow()
    if (!pending || stopped || showing || !interactive || !options.canPrompt() || !win?.isVisible() || !win.isFocused())
      return
    const prompt = pending
    showing = win
    const install = prompt.kind === 'install'
    void dialog
      .showMessageBox(
        win,
        install
          ? {
              title: t('update.downloadComplete'),
              message: t('update.readyToInstall'),
              buttons: [t('update.install'), t('update.remindLater')],
              defaultId: 1,
              cancelId: 1,
              type: 'question',
            }
          : {
              title: t('update.newVersionTitle', { version: prompt.version }),
              message: t('update.newVersionMessage', { version: prompt.version }),
              detail: t('update.newVersionDetail'),
              buttons: [t('update.downloadNow'), t('update.cancel')],
              defaultId: 0,
              cancelId: 1,
              type: 'question',
              noLink: true,
            }
      )
      .then(async (result) => {
        if (
          stopped ||
          showing !== win ||
          options.getWindow() !== win ||
          pending !== prompt ||
          !interactive ||
          !options.canPrompt()
        )
          return
        pending = undefined
        if (result.response !== 0) return
        if (install) await options.install()
        else download()
      })
      .catch((error) => {
        if (showing === win && pending === prompt) pending = undefined
        logger.error('[Update] Prompt failed', error)
      })
      .finally(() => {
        if (showing === win) showing = undefined
        showPending()
      })
  }

  function bind(win: BrowserWindow) {
    interactive = false
    win.on('focus', showPending)
    win.on('show', showPending)
    win.webContents.on('did-start-navigation', ({ isSameDocument, isMainFrame }) => {
      if (isMainFrame && !isSameDocument) interactive = false
    })
    win.once('closed', () => {
      win.off('focus', showPending)
      win.off('show', showPending)
      if (showing === win) showing = undefined
    })
  }

  autoUpdater.on('update-available', (info) => {
    if (stopped || pending) return
    if (!isManualCheck) {
      if (!isPreReleaseVersion(info.version)) download()
      return
    }
    pending = { kind: 'available', version: info.version }
    showPending()
  })
  autoUpdater.on('download-progress', (progress) => {
    if (!stopped) options.getWindow()?.webContents.send('update-download-progress', progress.percent)
  })
  autoUpdater.on('update-downloaded', (info) => {
    if (stopped || pending?.kind === 'install') return
    pending = { kind: 'install', version: info.version }
    showPending()
  })
  autoUpdater.on('update-not-available', () => {
    if (stopped) return
    if (isFirstShow) isFirstShow = false
    else options.getWindow()?.webContents.send('show-message', { type: 'success', message: t('update.upToDate') })
  })
  autoUpdater.on('error', handleUpdateError)
  return {
    bind,
    setInteractive(ready: boolean) {
      interactive = ready
      showPending()
    },
    start() {
      configureUpdateProxy()
      timer = setTimeout(() => {
        if (stopped) return
        isManualCheck = false
        resetToDefaultSource()
        void autoUpdater.checkForUpdates().catch((error) => logger.error('[Update] Check failed', error))
      }, 3000)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      cancelUpdateFallback()
      autoUpdater.off('error', handleUpdateError)
      autoUpdater.on('error', (error) => logger.error('[Update] Updater stopped', error))
    },
  }
}

export function manualCheckForUpdates(): void {
  configureUpdateProxy()
  isManualCheck = true
  isFirstShow = false
  resetToDefaultSource()

  autoUpdater.checkForUpdates().catch((error) => {
    console.log('[Update] Manual update check failed:', error)
    logger.error(`[Update] Manual update check failed: ${error}`)
  })
}

export function simulateUpdateDialog(win: BrowserWindow): void {
  void dialog.showMessageBox(win, {
    title: t('update.newVersionTitle', { version: '9.9.9' }),
    message: t('update.newVersionMessage', { version: '9.9.9' }),
    detail: t('update.newVersionDetail'),
    buttons: [t('update.downloadNow'), t('update.cancel')],
    defaultId: 0,
    cancelId: 1,
    type: 'question',
    noLink: true,
  })
}

function isPreReleaseVersion(version: string): boolean {
  return /-/.test(version)
}

function configureUpdater(): void {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
}

async function checkRequiredUpdateWithFallback() {
  try {
    return await autoUpdater.checkForUpdates()
  } catch (error) {
    if (!(error instanceof Error) || !isUpdateNetworkError(error)) throw error
    logger.warn('[Update] Required update check failed on R2 mirror; retrying with GitHub')
    switchToGitHubUpdateSource()
    return await autoUpdater.checkForUpdates()
  }
}

async function showRequiredUpdateFailure(minRuntimeVersion: string): Promise<void> {
  const result = await dialog.showMessageBox({
    title: t('update.requiredUpdateFailedTitle'),
    message: t('update.requiredUpdateFailedMessage'),
    detail: t('update.requiredUpdateFailedDetail', { minRuntimeVersion }),
    buttons: [t('update.openDownloadPage'), t('update.quit')],
    defaultId: 0,
    cancelId: 1,
    type: 'error',
    noLink: true,
  })

  if (result.response === 0) {
    await openOfficialReleasesAndQuit()
    return
  }
  app.quit()
}

async function openOfficialReleasesAndQuit(): Promise<void> {
  try {
    await shell.openExternal(OFFICIAL_RELEASES_URL)
  } catch (error) {
    logger.error('[Update] Failed to open the official releases page', error)
    dialog.showErrorBox(
      t('update.requiredUpdateFailedTitle'),
      `${t('update.openDownloadFailed')}\n\n${OFFICIAL_RELEASES_URL}`
    )
  } finally {
    app.quit()
  }
}
