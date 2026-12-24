import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setImmediate as settle } from 'node:timers/promises'
import ts from 'typescript'
import * as Vue from 'vue'
import { renderToString } from '@vue/server-renderer'
import { compileScript, parse } from 'vue/compiler-sfc'
import type { ChatRecordMessage, ChatRecordQuery } from './types'

// Execute the real SFC setup and watchers in an effect scope. Only the view and data adapters are stubbed.
const load = createRequire(import.meta.url)
function compileComponent(filename: string, inlineTemplate = false) {
  const file = new URL(filename, import.meta.url)
  const script = compileScript(parse(readFileSync(file, 'utf8'), { filename: file.pathname }).descriptor, {
    id: filename,
    inlineTemplate,
  })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const factory = new Function('require', 'exports', js + '\nreturn exports.default')
  return (mocks: Record<string, unknown>) =>
    factory((name: string) => mocks[name] ?? (name.endsWith('.vue') ? {} : load(name)), {})
}
const listComponent = compileComponent('./MessageList.vue')
const workspaceComponent = compileComponent('./ChatRecordWorkspace.vue')
const message = (id: number) => ({ id, timestamp: id * 100, content: String(id) }) as ChatRecordMessage
const page = (id: number, total = 1) => ({ messages: [message(id)], total, hasMore: true })

function setup(t: test.TestContext, service: object) {
  const props = Vue.reactive<{
    query: ChatRecordQuery
    dataVersion?: number
    externalMessages?: ChatRecordMessage[]
    externalScrollBehavior?: string
  }>({ query: { sessionId: 's', keywords: ['first'] } })
  const positions: unknown[] = []
  const counts: number[] = []
  const times: number[][] = []
  const runList = listComponent({
    vue: { ...Vue, onUnmounted: Vue.onScopeDispose },
    'vue-i18n': { useI18n: () => ({}) },
    '@/stores/session': { useSessionStore: () => ({ getSessionById: () => null }) },
    '@/services': { useMessageService: () => service },
    '@tanstack/vue-virtual': {
      useVirtualizer: () =>
        Vue.ref({
          getVirtualItems: () => [{ index: 0 }],
          scrollToIndex: (index: number) => positions.push(['index', index]),
          scrollToOffset: (offset: number) => positions.push(['offset', offset]),
        }),
    },
  }).setup
  const scope = Vue.effectScope()
  t.after(() => scope.stop())
  const view = scope.run(() =>
    runList(props, {
      expose: () => {},
      emit(event: string, value: unknown) {
        if (event === 'count-change') counts.push(value as number)
        if (event === 'message-timestamps-change') times.push(value as number[])
      },
    })
  ) as {
    messages: Vue.Ref<ChatRecordMessage[]>
    isLoading: Vue.Ref<boolean>
    isLoadingMore: Vue.Ref<boolean>
    updateVisibleMessage: () => void
    loadMoreBefore: () => Promise<void>
    loadMoreAfter: () => Promise<void>
  }
  return { props, positions, counts, times, view, scope, ids: () => view.messages.value.map((m) => m.id) }
}

test('record bubbles use the source owner even when a different chat is open', async () => {
  const sessions = [
    { id: 'a', ownerId: 'alice' },
    { id: 'b', ownerId: 'bob' },
  ]
  const mocks = {
    vue: Vue,
    'vue-i18n': { useI18n: () => ({ t: (key: string) => key }) },
    '@/stores/session': {
      useSessionStore: () => ({ getSessionById: (id: string) => sessions.find((item) => item.id === id) ?? null }),
    },
  }
  const list = compileComponent(
    './MessageList.vue',
    true
  )({
    ...mocks,
    './MessageItem.vue': compileComponent('./MessageItem.vue', true)(mocks),
    '@/services': {},
    '@tanstack/vue-virtual': {
      useVirtualizer: () =>
        Vue.ref({
          getTotalSize: () => 80,
          getVirtualItems: () => [{ key: 1, index: 0, start: 0 }],
          scrollToOffset: () => {},
        }),
    },
  })
  const render = async (senderPlatformId: string, sessionId: string) => {
    const app = Vue.createSSRApp(list, {
      query: { sessionId },
      externalMessages: [{ ...message(1), senderPlatformId }],
    })
    app.component('UIcon', () => null)
    const html = await renderToString(app)
    assert.match(html, /data-message-id="1"/)
    return html.includes('flex-row-reverse')
  }
  assert.equal(await render('bob', 'b'), true)
  assert.equal(await render('alice', 'b'), false)
  assert.equal(await render('alice', 'missing'), false)
  sessions[1].ownerId = 'carol'
  assert.equal(await render('carol', 'b'), true)
})

test('the last search owns rows, counts, timestamps and loading after stale successes and errors', async (t) => {
  const old = Promise.withResolvers<ReturnType<typeof page>>()
  const lateError = Promise.withResolvers<ReturnType<typeof page>>()
  const latest = Promise.withResolvers<ReturnType<typeof page>>()
  const { props, view, counts, times, ids } = setup(t, {
    searchMessages: async (_id: string, [word]: string[]) =>
      word === 'first' ? old.promise : word === 'next' ? lateError.promise : latest.promise,
  })
  await Vue.nextTick()
  props.query = { sessionId: 's', keywords: ['next'] }
  await Vue.nextTick()
  props.query = { sessionId: 's', keywords: ['final'] }
  await Vue.nextTick()
  lateError.reject(new Error('stale'))
  await settle()
  assert.equal(view.isLoading.value, true)
  latest.resolve(page(2))
  await settle()
  old.resolve(page(1))
  await settle()
  assert.deepEqual(ids(), [2])
  assert.equal(counts.at(-1), 1)
  assert.deepEqual(times.at(-1), [200])
  assert.equal(view.isLoading.value, false)
})

test('a late page cannot append to a different query or move its cursor', async (t) => {
  const oldPage = Promise.withResolvers<ReturnType<typeof page>>()
  const { props, view, ids } = setup(t, {
    searchMessages: async (id: string, _words: string[], _filter: unknown, _limit: number, offset: number) => {
      if (id === 'old') return offset === 0 ? page(1, 2) : oldPage.promise
      return page(10 + offset, 2)
    },
  })
  props.query = { sessionId: 'old', keywords: ['k'] }
  await settle()
  const more = view.loadMoreAfter()
  props.query = { sessionId: 'new', keywords: ['k'] }
  await settle()
  assert.equal(view.isLoadingMore.value, false)
  oldPage.resolve(page(2, 2))
  await more
  await view.loadMoreAfter()
  assert.deepEqual(ids(), [10, 11])
})

test('workspace keeps the explicit record target across filters, context jumps and non-chat routes', async (t) => {
  const scope = Vue.effectScope()
  t.after(() => scope.stop())
  const route = Vue.reactive({ name: 'group-chat', params: { id: 'a' } })
  const props = Vue.reactive<{ active: boolean; sessionId?: string; initialQuery?: ChatRecordQuery }>({
    active: true,
    sessionId: 'workspace',
    initialQuery: { sessionId: 'b', scrollToMessageId: 7 },
  })
  const run = workspaceComponent({
    vue: Vue,
    'vue-router': { useRoute: () => route },
    '@/stores/session': { useSessionStore: () => ({ getSessionDataVersion: () => 0 }) },
    'vue-i18n': { useI18n: () => ({}) },
    '@/composables/useToast': { useToast: () => ({}) },
    '@/services': {
      useSessionIndexService: () => ({ getStats: async () => ({ hasIndex: true }), getSessions: async () => [] }),
    },
  }).setup
  const view = scope.run(() => run(props, { expose: () => {} })) as {
    localQuery: Vue.Ref<ChatRecordQuery>
    effectiveSessionId: Vue.Ref<string | null>
    handleApplyFilter: (query: ChatRecordQuery) => void
    handleJumpToMessage: (id: number) => void
    handleResetFilter: () => void
  }
  view.handleApplyFilter({ keywords: ['term'] })
  assert.equal(view.localQuery.value.sessionId, 'b')
  route.name = 'global-ai'
  await Vue.nextTick()
  view.handleJumpToMessage(42)
  assert.deepEqual(view.localQuery.value, { sessionId: 'b', scrollToMessageId: 42 })
  view.handleResetFilter()
  assert.equal(view.effectiveSessionId.value, 'b')
  props.initialQuery = {}
  await Vue.nextTick()
  assert.equal(view.effectiveSessionId.value, 'workspace')
  props.sessionId = undefined
  await Vue.nextTick()
  assert.equal(view.effectiveSessionId.value, null)
  route.name = 'private-chat'
  await Vue.nextTick()
  assert.equal(view.localQuery.value.sessionId, 'a')
})

test('index generation preserves a newer search and matches messages that arrived before the timeline', async (t) => {
  const generation = Promise.withResolvers<number>()
  const scope = Vue.effectScope()
  t.after(() => scope.stop())
  let sessions: { id: number; startTs: number; endTs: number }[] = []
  const versions = Vue.reactive(new Map<string, number>())
  const runWorkspace = workspaceComponent({
    '@/stores/session': { useSessionStore: () => ({ getSessionDataVersion: (id: string) => versions.get(id) ?? 0 }) },
    vue: Vue,
    'vue-i18n': { useI18n: () => ({ t: (key: string) => key }) },
    'vue-router': { useRoute: () => ({ name: 'group-chat', params: { id: 'other' } }) },
    '@/composables/useToast': { useToast: () => ({ success: () => {} }) },
    '@/services': {
      useSessionIndexService: () => ({
        getStats: async () => ({ hasIndex: sessions.length > 0 }),
        getSessions: async () => sessions,
        generate: () => generation.promise,
      }),
    },
  }).setup
  const view = scope.run(() =>
    runWorkspace(Vue.reactive({ active: true, sessionId: 's', mode: 'page' }), { expose: () => {} })
  ) as {
    generateIndex: () => Promise<void>
    handleApplyFilter: (query: ChatRecordQuery) => void
    handleMessageTimestampsChange: (times: number[]) => void
    localQuery: Vue.Ref<ChatRecordQuery>
    matchedSessionIds: Vue.Ref<Set<number> | undefined>
  }
  await settle()
  const generating = view.generateIndex()
  view.handleApplyFilter({ keywords: ['search'] })
  view.handleMessageTimestampsChange([200])
  sessions = [
    { id: 1, startTs: 100, endTs: 150 },
    { id: 2, startTs: 190, endTs: 210 },
  ]
  generation.resolve(2)
  await generating
  assert.deepEqual(view.localQuery.value, { sessionId: 's', keywords: ['search'] })
  assert.deepEqual(Array.from(view.matchedSessionIds.value ?? []), [2])
  sessions = [{ id: 3, startTs: 190, endTs: 220 }]
  versions.set('other', 1)
  await settle()
  assert.deepEqual(Array.from(view.matchedSessionIds.value ?? []), [2])
  versions.set('s', 1)
  await settle()
  assert.deepEqual(Array.from(view.matchedSessionIds.value ?? []), [3])
  assert.deepEqual(view.localQuery.value, { sessionId: 's', keywords: ['search'] })
})

test('a write refreshes an unchanged record filter and keeps explicit context positioning', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let latest = 1
  const { props, positions, ids } = setup(t, {
    searchMessages: async (_id: string, terms: string[]) => page(terms[0] === 'first' ? latest : 0),
    getMessagesBefore: async () => page(2),
    getMessageContext: async (_id: string, cursor: number) => [message(cursor)],
    getMessagesAfter: async () => page(latest),
  })
  await settle()
  latest = 2
  props.dataVersion = 1
  await settle()
  assert.deepEqual(ids(), [2])
  props.query = { sessionId: 's', scrollToMessageId: 3 }
  await settle()
  positions.length = 0
  latest = 4
  props.dataVersion = 2
  await settle()
  t.mock.timers.tick(150)
  assert.deepEqual(ids(), [2, 3, 4])
  assert.deepEqual(positions, [['index', 1]])
})

test('deleting the visible anchor restores the filtered results and pagination', async (t) => {
  let deleted = false
  const { view, props, ids } = setup(t, {
    searchMessages: async (_id: string, terms: string[], _filter: unknown, _limit: number, offset: number) =>
      terms[0] === 'first' ? page((deleted ? 8 : 7) + offset, 2) : page(0),
    getMessageContext: async () => [],
    getMessagesBefore: async () => ({ messages: [], hasMore: false }),
    getMessagesAfter: async () => ({ messages: [], hasMore: false }),
  })
  await settle()
  assert.deepEqual(ids(), [7])
  view.updateVisibleMessage()
  deleted = true
  props.dataVersion = 1
  await settle()
  assert.deepEqual(ids(), [8])
  await view.loadMoreAfter()
  assert.deepEqual(ids(), [8, 9])
})

test('an old context page cannot prepend to a new target or reposition it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const earlier = Promise.withResolvers<ReturnType<typeof page>>()
  const { props, view, positions, ids } = setup(t, {
    searchMessages: async () => page(1),
    getMessagesBefore: async (_id: string, cursor: number) => (cursor === 2 ? earlier.promise : page(cursor - 1)),
    getMessagesAfter: async (_id: string, cursor: number) => page(cursor + 1),
    getMessageContext: async (_id: string, cursor: number) => [message(cursor)],
  })
  props.query = { sessionId: 's', scrollToMessageId: 3 }
  await settle()
  const pending = view.loadMoreBefore()
  props.query = { sessionId: 's', scrollToMessageId: 6 }
  await settle()
  earlier.resolve(page(1))
  await pending
  t.mock.timers.tick(100)
  assert.deepEqual(ids(), [5, 6, 7])
  assert.deepEqual(positions, [['index', 1]])
})

test('switching to external messages discards outstanding positioning and preserves expansion scroll', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { props, positions, ids, scope } = setup(t, {
    searchMessages: async () => page(1),
    getMessagesBefore: async () => page(2),
    getMessagesAfter: async () => page(4),
    getMessageContext: async () => [message(3)],
  })
  props.query = { sessionId: 'a', scrollToMessageId: 3 }
  await settle()
  props.externalMessages = [message(3)]
  props.externalScrollBehavior = 'preserve'
  await settle()
  positions.length = 0
  props.externalMessages = [message(3), message(5)]
  await settle()
  t.mock.timers.tick(150)
  assert.deepEqual(ids(), [3, 5])
  assert.deepEqual(positions, [])
  props.externalMessages = undefined
  await settle()
  assert.deepEqual(ids(), [2, 3, 4])
  scope.stop()
  t.mock.timers.tick(150)
  assert.deepEqual(positions, [])
})
