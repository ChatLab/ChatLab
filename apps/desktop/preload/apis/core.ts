import { webUtils } from 'electron'
import { request, send, listen } from '../ipc'

export const extendedApi = {
  minimize: () => send('window-min'),
  toggleMaximize: () => send('window-maxOrRestore'),
  closeWindow: () => send('window-close'),
  quit: () => send('app:quit'),
  onWindowState: listen('windowState'),
  setLocale: (lang: string) => send('locale:change', lang),
  setDebugMode: (value: boolean) => send('app:setDebugMode', value),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  setThemeSource: (mode: 'system' | 'light' | 'dark') => send('window:setThemeSource', mode),
  setTitleBarOverlayColor: (color: string) => send('window:setTitleBarOverlayColor', color),
  dialog: { showOpenDialog: request('dialog:showOpenDialog') },
  clipboard: { copyImage: request('copyImage') },
  app: {
    getVersion: request('app:getVersion'),
    checkUpdate: request('check-update'),
    fetchRemoteConfig: request('app:fetchRemoteConfig'),
    getAnalyticsEnabled: request('analytics:getEnabled'),
    setAnalyticsEnabled: request('analytics:setEnabled'),
    trackDailyActive: request('analytics:trackDailyActive'),
    trackAnalyticsEvent: request('analytics:track'),
    relaunch: request('app:relaunch'),
    getOpenAtLogin: request('app:getOpenAtLogin'),
    setOpenAtLogin: request('app:setOpenAtLogin'),
    getDesktopCloseBehavior: request('app:getDesktopCloseBehavior'),
    setDesktopCloseBehavior: request('app:setDesktopCloseBehavior'),
    getDesktopUiScale: request('app:getDesktopUiScale'),
    setDesktopUiScale: request('app:setDesktopUiScale'),
  },
}
