import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { setImmediate as settle } from 'node:timers/promises'
import ts from 'typescript'
import * as Vue from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import type { ChatRecordMessage, ChatRecordQuery } from './types'

// Execute the real SFC setup and watchers in an effect scope. Only the view and data adapters are stubbed.
const load = createRequire(import.meta.url)
function compileSetup(filename: string) {
  const file = new URL(filename, import.meta.url)
  const script = compileScript(parse(readFileSync(file, 'utf8'), { filename: file.pathname }).descriptor, {
    id: filename,
  })
  const js = ts.transpileModule(script.content, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText
  const factory = new Function('require', 'exports', js + '\nreturn exports.default')
  return (mocks: Record<string, unknown>) =>
    factory((name: string) => (name.endsWith('.vue') ? {} : (mocks[name] ?? load(name))), {}).setup
}
const listSetup = compileSetup('./MessageList.vue')
const workspaceSetup = compileSetup('./ChatRecordWorkspace.vue')
const message = (id: number) => ({ id, timestamp: id * 100, content: String(id) }) as ChatRecordMessage
const page = (id: number, total = 1) => ({ messages: [message(id)], total, hasMore: true })

function setup(t: test.TestContext, service: object) {
  const props = Vue.reactive<{
    query: ChatRecordQuery
    externalMessages?: ChatRecordMessage[]
    externalScrollBehavior?: string
  }>({ query: { sessionId: 's', keywords: ['first'] } })
  const positions: unknown[] = []
  const counts: number[] = []
  const times: number[][] = []
  const runList = listSetup({
    vue: { ...Vue, onUnmounted: Vue.onScopeDispose },
    'vue-i18n': { useI18n: () => ({}) },
    '@/stores/session': { useSessionStore: () => ({ currentSessionId: null }) },
    '@/services': { useMessageService: () => service },
    '@tanstack/vue-virtual': {
      useVirtualizer: () =>
        Vue.ref({
          scrollToIndex: (index: number) => positions.push(['index', index]),
          scrollToOffset: (offset: number) => positions.push(['offset', offset]),
        }),
    },
  })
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
    loadMoreBefore: () => Promise<void>
    loadMoreAfter: () => Promise<void>
  }
  return { props, positions, counts, times, view, scope, ids: () => view.messages.value.map((m) => m.id) }
}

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

test('index generation preserves a newer search and matches messages that arrived before the timeline', async (t) => {
  const generation = Promise.withResolvers<number>()
  const scope = Vue.effectScope()
  t.after(() => scope.stop())
  let sessions: { id: number; startTs: number; endTs: number }[] = []
  const runWorkspace = workspaceSetup({
    vue: Vue,
    'vue-i18n': { useI18n: () => ({ t: (key: string) => key }) },
    pinia: { storeToRefs: () => ({ currentSessionId: Vue.ref(null) }) },
    '@/stores/session': { useSessionStore: () => ({}) },
    '@/composables/useToast': { useToast: () => ({ success: () => {} }) },
    '@/services': {
      useSessionIndexService: () => ({
        getStats: async () => ({ hasIndex: sessions.length > 0 }),
        getSessions: async () => sessions,
        generate: () => generation.promise,
      }),
    },
  })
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
