import { dialog, app } from 'electron'
import type { IpcContext } from './types'
import { getUserDataDir } from '../paths/locations'
import { isInsideAppInstallDir } from '../utils/pathUtils'

export function registerCacheHandlers(ctx: IpcContext): void {
  console.log('[IPC] Registering cache handlers (IPC-only subset)...')

  ctx.handle('cache:selectDataDir', async () => {
    try {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory', 'createDirectory'],
        defaultPath: getUserDataDir(),
        title: '选择数据目录',
        buttonLabel: '选择',
      })

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false }
      }

      const selectedPath = result.filePaths[0]

      try {
        const exePath = app.getPath('exe')
        if (isInsideAppInstallDir(selectedPath, exePath)) {
          return { success: false, error: 'INSTALL_DIR_FORBIDDEN' }
        }
      } catch {
        // exe path unavailable, skip check
      }

      return { success: true, path: selectedPath }
    } catch (error) {
      console.error('[Cache] Error selecting data dir:', error)
      return { success: false, error: String(error) }
    }
  })
}
