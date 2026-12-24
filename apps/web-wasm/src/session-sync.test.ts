import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { createPinia, setActivePinia } from 'pinia'
import { registerAdapter } from '@/services/registry'
import { WebWasmSessionSync, type WebWasmSessionSyncChannel } from './session-sync'

class FakeChannelBus {
  readonly channels = new Set<FakeChannel>()

  create(): FakeChannel {
    const channel = new FakeChannel(this)
    this.channels.add(channel)
    return channel
  }
}

class FakeChannel implements WebWasmSessionSyncChannel {
  private readonly listeners = new Set<(event: MessageEvent<unknown>) => void>()

  constructor(private readonly bus: FakeChannelBus) {}

  postMessage(message: unknown): void {
    for (const channel of this.bus.channels) {
      if (channel === this) continue
      channel.emit(message)
    }
  }

  addEventListener(_type: 'message', listener: (event: MessageEvent<unknown>) => void): void {
    this.listeners.add(listener)
  }

  removeEventListener(_type: 'message', listener: (event: MessageEvent<unknown>) => void): void {
    this.listeners.delete(listener)
  }

  close(): void {
    this.bus.channels.delete(this)
    this.listeners.clear()
  }

  private emit(message: unknown): void {
    for (const listener of this.listeners) listener({ data: message } as MessageEvent<unknown>)
  }
}

describe('WebWasmSessionSync', () => {
  it('notifies other tabs about successful session mutations without echoing to the sender', () => {
    const bus = new FakeChannelBus()
    const first = new WebWasmSessionSync(bus.create())
    const second = new WebWasmSessionSync(bus.create())
    const firstEvents: string[] = []
    const secondEvents: string[] = []
    first.subscribe((event) => firstEvents.push(`${event.type}:${event.sessionId}`))
    second.subscribe((event) => secondEvents.push(`${event.type}:${event.sessionId}`))

    first.publish({ type: 'rename', sessionId: 'session-one' })

    assert.deepEqual(firstEvents, [])
    assert.deepEqual(secondEvents, ['rename:session-one'])
    first.dispose()
    second.dispose()
  })

  it('refreshes only imported sessions, keeps the last rename and removes a deleted chat even during an older read', async () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
    setActivePinia(createPinia())
    const { useSessionStore } = await import('@/stores/session')
    const store = useSessionStore()
    const bus = new FakeChannelBus()
    const writer = new WebWasmSessionSync(bus.create())
    const reader = new WebWasmSessionSync(bus.create())
    const unsubscribe = reader.subscribeToSessions(store)
    const initial = ['a', 'b'].map((id) => ({ id, name: 'Same', messageCount: 3 }))
    const pending = Promise.withResolvers<typeof initial>()
    let snapshot = Promise.resolve(initial)
    registerAdapter('data', { getSessions: () => snapshot })
    await store.loadSessions()
    snapshot = pending.promise
    writer.publish({ type: 'import', sessionId: 'a' })
    writer.publish({ type: 'import', sessionId: 'a' })
    writer.publish({ type: 'rename', sessionId: 'b' })
    snapshot = Promise.resolve([initial[0], { ...initial[1], name: 'Changed' }])
    pending.resolve(initial)
    await settle()
    assert.equal(store.getSessionById('b')?.name, 'Changed')
    assert.equal(store.getSessionDataVersion('b'), 0)
    assert.ok(store.getSessionDataVersion('a') > 0)
    const old = Promise.withResolvers<typeof initial>()
    snapshot = old.promise
    const loading = store.loadSessions()
    writer.publish({ type: 'delete', sessionId: 'a' })
    snapshot = Promise.resolve([{ ...initial[1], name: 'Changed' }])
    old.resolve(initial)
    await loading
    assert.equal(store.getSessionById('a'), null)
    assert.deepEqual(
      store.sessions.map((session) => session.id),
      ['b']
    )
    unsubscribe()
    writer.publish({ type: 'delete', sessionId: 'b' })
    await settle()
    assert.ok(store.getSessionById('b'))
    reader.dispose()
    writer.dispose()
    assert.equal(bus.channels.size, 0)
  })

  it('ignores malformed channel messages', () => {
    const bus = new FakeChannelBus()
    const sender = bus.create()
    const receiver = new WebWasmSessionSync(bus.create())
    let received = false
    receiver.subscribe(() => {
      received = true
    })

    sender.postMessage({ type: 'unknown', sessionId: 'session-one' })

    sender.postMessage({ type: 'delete', sessionId: '' })
    assert.equal(received, false)
    receiver.dispose()
  })
})
