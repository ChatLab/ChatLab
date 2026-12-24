import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createLifecycle, registerExitIpc } from './lifecycle'
import { createDesktopIpc } from '../ipc/bridge'
import { replyToPage } from '../ipc/types'

test('a cancelled exit keeps services open and concurrent requests share one confirmed transition', async () => {
  const prepared = Promise.withResolvers<void>()
  const reasons: string[] = []
  let confirm = false
  const lifecycle = createLifecycle({
    confirm: async () => confirm,
    prepare: () => prepared.promise,
    finish: (reason) => {
      assert.equal(lifecycle.canClose(), true)
      reasons.push(reason)
    },
    failed: () => assert.fail(),
  })
  assert.equal(await lifecycle.request('restart'), false)
  assert.equal(lifecycle.isClosing(), false)
  confirm = true
  const installing = lifecycle.request('install')
  let blocked = false
  lifecycle.beforeQuit({
    preventDefault() {
      blocked = true
    },
  })
  assert.equal(blocked, true)
  assert.equal(lifecycle.request('restart'), installing)
  await Promise.resolve()
  assert.equal(lifecycle.canClose(), false)
  prepared.resolve()
  await installing
  lifecycle.beforeQuit({ preventDefault: () => assert.fail() })
  await lifecycle.request('install')
  assert.deepEqual(reasons, ['install'])
})

test('relaunch waits for pending saves and is never scheduled twice', async () => {
  const actions: string[] = []
  const lifecycle = createLifecycle({
    confirm: async () => true,
    prepare: async () => {
      actions.push('saved')
    },
    finish: (reason) => actions.push(reason),
    failed: () => assert.fail(),
  })
  await Promise.all([lifecycle.request('restart'), lifecycle.request('restart')])
  assert.deepEqual(actions, ['saved', 'restart'])
})

test('a replacement page cannot receive old progress or acknowledge a different exit request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ipc = new EventEmitter()
  const sent: string[] = []
  let id = ''
  const frame = {
    url: 'http://localhost:13100/',
    isDestroyed: () => false,
    detached: false,
    send: (name: string, key: string) => {
      sent.push(name)
      id = key
    },
  }
  const webContents = {
    mainFrame: frame,
    isDestroyed: () => false,
    isCrashed: () => false,
    isLoadingMainFrame: () => false,
  }
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false })
  const event = { senderFrame: frame, sender: webContents }
  const send = replyToPage(event as never)
  const flush = registerExitIpc(
    createDesktopIpc(ipc as never, () => win as never, { devUrl: frame.url, rendererHtmlPath: '' }),
    () => win as never,
    () => {}
  )
  assert.equal(await flush(), false)
  ipc.emit('app:preferencesReady', event)
  const save = flush()
  ipc.emit('app:preferencesFlushed', { senderFrame: null }, id, false)
  ipc.emit('app:preferencesFlushed', event, 'stale', false)
  ipc.emit('app:preferencesFlushed', event, id, true)
  assert.equal(await save, true)
  const timeout = flush()
  t.mock.timers.tick(1550)
  assert.equal(await timeout, false)
  webContents.mainFrame = { ...frame }
  send('chat:importProgress', {})
  assert.equal(await flush(), false)
  assert.deepEqual(sent, ['app:prepareExit', 'app:prepareExit'])
})
