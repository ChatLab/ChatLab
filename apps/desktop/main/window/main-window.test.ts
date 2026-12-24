import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import type { MainWindowOptions } from './main-window'

test('a single hidden window is restored or rebuilt with no stale theme or focus callbacks', async (t) => {
  const theme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false })
  const windows: FakeWindow[] = []
  let closing = false
  let bound = false
  const load = Promise.withResolvers<void>()
  class FakeWindow extends EventEmitter {
    destroyed = false
    minimized = false
    visible = false
    focused = false
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: () => undefined,
      isDestroyed: () => this.destroyed,
    })
    constructor() {
      super()
      windows.push(this)
    }
    setTitleBarOverlay = () => undefined
    show() {
      this.visible = true
    }
    focus() {
      this.focused = true
    }
    restore() {
      this.minimized = false
    }
    isMinimized() {
      return this.minimized
    }
    isDestroyed() {
      return this.destroyed
    }
    loadFile() {
      assert.ok(bound)
      return load.promise
    }
  }
  await t.mock.module('electron', { namedExports: { BrowserWindow: FakeWindow, shell: {}, nativeTheme: theme } })
  await t.mock.module('@electron-toolkit/utils', {
    namedExports: { is: { dev: false }, platform: { isWindows: true } },
  })
  await t.mock.module('@openchatlab/config', { namedExports: { loadConfig: () => ({ desktop: { ui_scale: 1 } }) } })
  await t.mock.module('./windows-tray', { namedExports: { ensureWindowsTray: () => {} } })
  await t.mock.module('../logger', { namedExports: { logger: {} } })
  const { openMainWindow, getMainWindow } = await import('./main-window.js')
  const options: MainWindowOptions = {
    preloadPath: 'preload',
    rendererHtmlPath: 'index.html',
    isClosing: () => closing,
    canClose: () => false,
    onCreate() {
      bound = true
    },
    wake: () => undefined,
    quit: () => undefined,
    sessionEnd: () => undefined,
  }
  const first = openMainWindow(options)
  assert.equal(openMainWindow(options), first)
  load.resolve()
  await first
  const win = windows[0]
  win.emit('ready-to-show')
  win.visible = false
  win.minimized = true
  await openMainWindow(options)
  assert.ok(win.visible && win.focused && !win.minimized)
  win.destroyed = true
  win.emit('closed')
  assert.equal(getMainWindow(), null)
  await openMainWindow(options)
  windows[1].emit('ready-to-show')
  assert.equal(theme.listenerCount('updated'), 1)
  assert.equal(getMainWindow(), windows[1])
  windows[1].destroyed = true
  windows[1].emit('closed')
  closing = true
  await openMainWindow(options)
  assert.equal(windows.length, 2)
})
