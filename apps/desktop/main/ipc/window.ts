/**
 * 窗口和文件系统操作 IPC 处理器
 */

import { app, dialog, clipboard, nativeTheme } from 'electron'
import { desktopConfigSchema, loadConfig, setConfigField } from '@openchatlab/config'
import { appLogger } from '@openchatlab/node-runtime'
import type { DesktopCloseBehavior } from '@openchatlab/shared-types'
import type { IpcContext } from './types'
import { manualCheckForUpdates } from '../update/manager'
import {
  applyCurrentTitleBarOverlay,
  applyTitleBarOverlayColor,
  resetCurrentTitleBarOverlayColor,
} from '../window/titlebar'
import { getDesktopAppVersion } from '../runtime/compat'
import { destroyWindowsTray } from '../window/windows-tray'

const REMOTE_CONFIG_ALLOWED_DOMAINS = ['chatlab.fun', '1app.top']
const REMOTE_CONFIG_TIMEOUT_MS = 8000
const REMOTE_CONFIG_MAX_BYTES = 1024 * 1024 // 1MB

function isAllowedRemoteConfigUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }

  if (parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  if (parsed.port && parsed.port !== '443') return false

  const hostname = parsed.hostname.toLowerCase()
  return REMOTE_CONFIG_ALLOWED_DOMAINS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
}

/**
 * 注册窗口和文件系统操作 IPC 处理器
 */
export function registerWindowHandlers(ctx: IpcContext): void {
  const { getWindow, requestExit } = ctx

  // ==================== 窗口操作 ====================
  ctx.on('window-min', () => {
    getWindow()?.minimize()
  })

  ctx.on('window-maxOrRestore', () => {
    const win = getWindow()
    if (!win) return
    const winSizeState = win.isMaximized()
    if (winSizeState) {
      win.restore()
    } else {
      win.maximize()
    }
  })

  ctx.on('window-close', () => getWindow()?.close())
  ctx.on('app:quit', () => {
    void requestExit('quit')
  })

  // 设置主题模式
  ctx.on('window:setThemeSource', (_, mode: 'system' | 'light' | 'dark') => {
    const win = getWindow()
    if (!win) return
    if (!['system', 'light', 'dark'].includes(mode)) return
    nativeTheme.themeSource = mode

    // Windows 上动态更新 overlay 颜色以匹配主题
    if (process.platform === 'win32') {
      resetCurrentTitleBarOverlayColor()
      applyCurrentTitleBarOverlay(win, nativeTheme.shouldUseDarkColors)
    }
  })

  ctx.on('window:setTitleBarOverlayColor', (_, color: string) => {
    const win = getWindow()
    if (!win) return
    if (!/^#[0-9a-f]{6}$/i.test(color)) return

    if (process.platform === 'win32') {
      applyTitleBarOverlayColor(win, color)
    }
  })

  // ==================== 应用信息 ====================
  ctx.handle('app:getVersion', () => {
    return getDesktopAppVersion(app.getVersion())
  })

  // 重启应用
  ctx.handle('app:relaunch', () => {
    return requestExit('restart').then(() => {})
  })

  // 获取远程配置（支持 JSON 和纯文本/Markdown）
  ctx.handle('app:fetchRemoteConfig', async (_, url: string) => {
    const normalizedUrl = typeof url === 'string' ? url.trim() : ''
    if (!isAllowedRemoteConfigUrl(normalizedUrl)) {
      return { success: false, error: 'URL is not allowed' }
    }

    const abortController = new AbortController()
    const timeout = setTimeout(() => abortController.abort(), REMOTE_CONFIG_TIMEOUT_MS)

    try {
      // 使用 manual 重定向模式，手动验证每个重定向目标
      let currentUrl = normalizedUrl
      let response = await fetch(currentUrl, {
        signal: abortController.signal,
        redirect: 'manual',
      })

      // 处理重定向链（最多跟随3次重定向，避免无限循环）
      let redirectCount = 0
      const maxRedirects = 3

      while (response.status >= 300 && response.status < 400 && redirectCount < maxRedirects) {
        redirectCount++

        const location = response.headers.get('location')
        if (!location) {
          return { success: false, error: `Redirect response without location header (hop ${redirectCount})` }
        }

        // 构建完整的重定向 URL
        const redirectUrl = new URL(location, currentUrl).href
        if (!isAllowedRemoteConfigUrl(redirectUrl)) {
          return { success: false, error: `Redirect URL is not allowed (hop ${redirectCount}): ${redirectUrl}` }
        }

        // 跟随重定向
        currentUrl = redirectUrl
        response = await fetch(currentUrl, {
          signal: abortController.signal,
          redirect: 'manual',
        })
      }

      // 检查是否超过最大重定向次数（严格大于，允许恰好等于最大次数）
      if (redirectCount > maxRedirects) {
        return { success: false, error: `Too many redirects (exceeded ${maxRedirects})` }
      }

      // 验证最终响应的 URL
      const finalUrl = response.url || currentUrl
      if (!isAllowedRemoteConfigUrl(finalUrl)) {
        return { success: false, error: 'Final URL is not allowed' }
      }

      const contentType = response.headers.get('content-type') || ''
      const contentLength = Number(response.headers.get('content-length') || 0)

      if (Number.isFinite(contentLength) && contentLength > REMOTE_CONFIG_MAX_BYTES) {
        return { success: false, error: 'Response is too large' }
      }

      if (!response.ok) {
        return { success: false, error: `HTTP ${response.status}: ${response.statusText}` }
      }

      const buffer = Buffer.from(await response.arrayBuffer())
      if (buffer.length > REMOTE_CONFIG_MAX_BYTES) {
        return { success: false, error: 'Response is too large' }
      }

      // 根据 Content-Type 或 URL 后缀决定解析方式
      const isJson = contentType.includes('application/json') || finalUrl.endsWith('.json')

      if (isJson) {
        const data = JSON.parse(buffer.toString('utf-8'))
        return { success: true, data }
      } else {
        // 纯文本/Markdown 等其他格式
        const data = buffer.toString('utf-8')
        return { success: true, data }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return { success: false, error: 'Request timeout' }
      }
      return { success: false, error: String(error) }
    } finally {
      clearTimeout(timeout)
    }
  })

  // ==================== 开机自启动 ====================
  ctx.handle('app:getOpenAtLogin', () => {
    if (!app.isPackaged) return false
    const { openAtLogin } = app.getLoginItemSettings()
    return openAtLogin
  })

  ctx.handle('app:setOpenAtLogin', (_, enabled: boolean) => {
    if (typeof enabled !== 'boolean') return { success: false, error: 'Invalid login preference' }
    if (!app.isPackaged) return { success: false, error: 'Not available in dev mode' }
    try {
      app.setLoginItemSettings({ openAtLogin: enabled })
      return { success: true }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  })

  // ==================== Desktop UI scale ====================
  ctx.handle('app:getDesktopUiScale', () => loadConfig().desktop.ui_scale)

  ctx.handle('app:setDesktopUiScale', (_, scale: number) => {
    const parsed = desktopConfigSchema.shape.ui_scale.safeParse(scale)
    if (typeof scale !== 'number' || !parsed.success) {
      return { success: false, error: 'Unsupported desktop UI scale' }
    }

    try {
      setConfigField('desktop.ui_scale', String(parsed.data))
      getWindow()?.webContents.setZoomFactor(parsed.data)
      appLogger.info('window', `Desktop UI scale changed to ${parsed.data}`)
      return { success: true }
    } catch (error) {
      appLogger.error('window', 'Failed to change desktop UI scale', error)
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  // ==================== Windows 关闭行为 ====================
  ctx.handle('app:getDesktopCloseBehavior', () => {
    return loadConfig().desktop.close_behavior
  })

  ctx.handle('app:setDesktopCloseBehavior', (_, behavior: DesktopCloseBehavior) => {
    if (behavior !== 'background' && behavior !== 'quit') {
      return { success: false, error: 'Unsupported desktop close behavior' }
    }

    try {
      setConfigField('desktop.close_behavior', behavior)
      if (behavior !== 'background') destroyWindowsTray()
      return { success: true }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  // ==================== 更新检查 ====================
  ctx.handle('check-update', manualCheckForUpdates)

  ctx.handle('copyImage', async (_, dataUrl: string) => {
    if (typeof dataUrl !== 'string' || !/^data:image\/\w+;base64,/.test(dataUrl))
      return { success: false, error: 'Invalid image' }
    try {
      // 从 data URL 中提取 base64 数据
      const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, '')
      const imageBuffer = Buffer.from(base64Data, 'base64')
      // 使用 nativeImage 创建图片并写入剪贴板
      const { nativeImage } = await import('electron')
      const image = nativeImage.createFromBuffer(imageBuffer)
      clipboard.writeImage(image)
      return { success: true }
    } catch (error) {
      console.error('Image copy error:', error)
      return { success: false, error: String(error) }
    }
  })

  // ==================== 文件系统操作 ====================
  // 显示打开对话框（通用）
  ctx.handle('dialog:showOpenDialog', async (_, options) => {
    try {
      return await dialog.showOpenDialog(options)
    } catch (error) {
      console.error('Failed to show dialog:', error)
      throw error
    }
  })
}
