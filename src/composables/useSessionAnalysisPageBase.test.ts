import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, reactive, ref, watch } from 'vue'
import { createMemoryHistory, createRouter, type RouteLocationNormalizedLoaded, type Router } from 'vue-router'
import { deleteSessionAndLeave, getSessionRoute } from '@/routes/session'
import { ChatType, MessageType } from '@/types/base'
import type { DailyActivity, HourlyActivity, MemberActivity } from '@/types/analysis'
import { registerAdapter } from '@/services/registry'
import type { DataAdapter } from '@/services/data/types'
import type { TimeFilter } from '@openchatlab/shared-types'

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } })
  setActivePinia(createPinia())
})

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function createDeferredLoads<T>(count: number): Deferred<T>[] {
  return Array.from({ length: count }, () => createDeferred<T>())
}

function createMember(name: string): MemberActivity {
  return {
    memberId: 1,
    platformId: name,
    name,
    messageCount: 1,
    percentage: 100,
  }
}

async function flushPromises() {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('direct links and browser history select only the routed chat, even before the catalog is available', async (t) => {
  await t.mock.module('@/utils', { namedExports: { formatLocalizedDate: () => '' } })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')
  const scope = effectScope()
  t.after(() => scope.stop())
  const requests: string[] = []
  registerAdapter('data', {
    getSession: async (id: string) => {
      requests.push(id)
      return { id }
    },
  } as unknown as DataAdapter)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: {} },
      { path: '/group/:id', name: 'group-chat', component: {} },
      { path: '/private/:id', name: 'private-chat', component: {} },
      { path: '/other/:id', name: 'other', component: {} },
    ],
  })
  await router.push('/private/b?tab=ai-chat&aiChatId=chat-2&timeMode=year&timeYear=2025')
  const route = reactive({ ...router.currentRoute.value })
  router.afterEach((to) => {
    Object.assign(route, to)
  })
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route,
      router,
      defaultTab: 'insights',
      validTabIds: ['insights', 'ai-chat'],
    })
  )!
  await flushPromises()
  assert.deepEqual(requests, ['b'])
  assert.equal(page.activeTab.value, 'ai-chat')
  assert.equal(page.initialTimeState.value.year, 2025)
  page.activeTab.value = 'insights'
  await flushPromises()
  assert.equal(route.query.tab, 'insights')
  assert.equal(route.query.timeYear, '2025')
  page.activeTab.value = 'ai-chat'
  await flushPromises()
  assert.equal(route.query.tab, 'ai-chat')
  page.timeRangeValue.value = {
    startTs: 1,
    endTs: 2,
    displayLabel: 'test',
    isFullRange: false,
    state: { mode: 'recent', recentDays: 730 },
  }
  await flushPromises()
  assert.equal(route.query.aiChatId, 'chat-2')
  assert.equal(route.query.timeDays, '730')
  await router.push(getSessionRoute({ type: ChatType.GROUP, id: 'a' }))
  await flushPromises()
  assert.equal(page.session.value?.id, 'a')
  assert.equal(page.activeTab.value, 'insights')
  assert.equal(page.initialTimeState.value.recentDays, 365)
  router.back()
  await flushPromises()
  assert.equal(page.session.value?.id, 'b')
  assert.equal(page.activeTab.value, 'ai-chat')
  assert.equal(page.initialTimeState.value.recentDays, 730)
  router.forward()
  await flushPromises()
  assert.equal(page.session.value?.id, 'a')
  assert.deepEqual(requests, ['b', 'a', 'b', 'a'])
  await router.push(getSessionRoute({ type: ChatType.PRIVATE, id: 'b' }))
  await flushPromises()
  assert.equal(page.initialTimeState.value.recentDays, 730)
  await router.push('/other/a')
  await flushPromises()
  assert.equal(page.currentSessionId.value, null)
  assert.equal(page.session.value, null)
  assert.deepEqual(requests, ['b', 'a', 'b', 'a', 'b'])

  const store = (await import('@/stores/session')).useSessionStore()
  registerAdapter('data', {
    deleteSession: async () => true,
    getSession: async (id: string) => ({ id }),
    getSessions: async () => [],
  })
  await store.deleteSession('a')
  await router.push('/private/b')
  assert.equal(page.initialTimeState.value.recentDays, 730)
  await router.push('/')
  await store.deleteSession('b')
  await router.push('/private/b')
  assert.equal(page.initialTimeState.value.recentDays, 365)
})

test('only a successful delete of the still visible chat leaves its page', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: {} },
      { path: '/group/:id', name: 'group-chat', component: {} },
      { path: '/private/:id', name: 'private-chat', component: {} },
    ],
  })
  await router.push('/private/b')
  await deleteSessionAndLeave(router, 'b', async () => false)
  assert.equal(router.currentRoute.value.path, '/private/b')
  const result = createDeferred<boolean>()
  const pending = deleteSessionAndLeave(router, 'b', () => result.promise)
  await router.push('/group/a')
  result.resolve(true)
  await pending
  assert.equal(router.currentRoute.value.path, '/group/a')
  await deleteSessionAndLeave(router, 'a', async () => true)
  assert.equal(router.currentRoute.value.path, '/')
})

test('the page and catalog show the same title, counts and owner without losing a valid page on refresh failure', async (t) => {
  await t.mock.module('@/utils', { namedExports: { formatLocalizedDate: () => '' } })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')
  const { useSessionStore } = await import('@/stores/session')
  const store = useSessionStore()
  const scope = effectScope()
  t.after(() => scope.stop())
  t.mock.method(console, 'error', () => undefined)
  const chat = { id: 'first', name: 'First', messageCount: 5, ownerId: null }
  let detail: typeof chat | null | Error = chat
  const catalog = createDeferred<object[]>()
  let list = catalog.promise
  registerAdapter('data', {
    getSessions: () => list,
    getSession: async () => {
      if (detail instanceof Error) throw detail
      return detail
    },
    renameSession: async () => true,
  })
  const loading = store.loadSessions()
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route: reactive({
        name: 'group-chat',
        params: { id: chat.id },
        query: {},
      }) as unknown as RouteLocationNormalizedLoaded,
      router: { replace: async () => undefined } as unknown as Router,
      defaultTab: 'ai-chat',
      validTabIds: ['ai-chat'],
    })
  )!
  await flushPromises()
  assert.equal(page.session.value?.messageCount, 5)
  assert.equal(store.sessions.length, 0)
  await store.renameSession(chat.id, 'Updated')
  assert.equal(page.session.value?.name, 'Updated')
  catalog.resolve([{ ...chat, name: 'Stale', messageCount: 3 }])
  await loading
  assert.equal(store.sessions[0].name, 'Updated')
  assert.equal(store.sessions[0].messageCount, 5)
  list = Promise.resolve([{ ...chat, name: 'Updated', messageCount: 8, ownerId: 'alice', groupAvatar: 'new' }])
  await store.loadSessions()
  assert.equal(page.session.value?.messageCount, 8)
  assert.equal(page.session.value?.ownerId, 'alice')
  assert.equal(page.session.value?.groupAvatar, 'new')
  detail = new Error('temporary outage')
  await page.loadData()
  assert.equal(page.session.value?.messageCount, 8)
  detail = null
  await page.loadData()
  assert.equal(page.session.value, null)
  assert.equal(page.isSessionSwitching.value, false)
  assert.equal(store.sessions[0].name, 'Updated')
})

test('only the latest analysis load may update results and loading state', async (t) => {
  await t.mock.module('@/utils', {
    namedExports: {
      formatLocalizedDate: () => '',
    },
  })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')

  const memberLoads = createDeferredLoads<MemberActivity[]>(2)
  const hourlyLoads = createDeferredLoads<HourlyActivity[]>(2)
  const dailyLoads = createDeferredLoads<DailyActivity[]>(2)
  const typeLoads = createDeferredLoads<Array<{ type: MessageType; count: number }>>(2)
  let loadIndex = 0

  registerAdapter('data', {
    getSession: async () => ({ id: 'session-one' }),
    getMemberActivity: () => memberLoads[loadIndex]!.promise,
    getHourlyActivity: () => hourlyLoads[loadIndex]!.promise,
    getDailyActivity: () => dailyLoads[loadIndex]!.promise,
    getMessageTypeDistribution: () => typeLoads[loadIndex++]!.promise,
  } as unknown as DataAdapter)

  t.mock.method(console, 'warn', () => undefined)
  const scope = effectScope()
  t.after(() => scope.stop())
  const route = reactive({
    name: 'group-chat',
    params: { id: 'session-one' },
    query: {},
  }) as unknown as RouteLocationNormalizedLoaded
  const router = { replace: async () => undefined } as unknown as Router
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route,
      router,
      defaultTab: 'insights',
      validTabIds: ['insights'],
    })
  )!

  assert.equal(page.isSessionSwitching.value, true)

  const staleLoad = page.loadAnalysisData()
  const latestLoad = page.loadAnalysisData()

  memberLoads[0]!.resolve([createMember('stale')])
  hourlyLoads[0]!.resolve([{ hour: 1, messageCount: 1 }])
  dailyLoads[0]!.resolve([
    { date: '2026-01-01', messageCount: 1, textCount: 1, imageCount: 0, emojiCount: 0, characterCount: 1 },
  ])
  typeLoads[0]!.resolve([{ type: MessageType.TEXT, count: 1 }])
  await staleLoad
  // Let the independent detail request complete while the active analysis is still pending.
  await flushPromises()

  assert.equal(page.session.value?.id, 'session-one')
  assert.equal(page.memberActivity.value.length, 0)
  assert.equal(page.isLoading.value, true)
  assert.equal(page.isSessionSwitching.value, true)

  memberLoads[1]!.resolve([createMember('latest')])
  hourlyLoads[1]!.resolve([{ hour: 2, messageCount: 2 }])
  dailyLoads[1]!.resolve([
    { date: '2026-02-02', messageCount: 2, textCount: 2, imageCount: 0, emojiCount: 0, characterCount: 2 },
  ])
  typeLoads[1]!.resolve([{ type: MessageType.IMAGE, count: 2 }])
  await latestLoad

  assert.equal(page.memberActivity.value[0]?.name, 'latest')
  assert.deepEqual(page.hourlyActivity.value, [{ hour: 2, messageCount: 2 }])
  assert.equal(page.isLoading.value, false)
  assert.equal(page.isSessionSwitching.value, false)
})

test('session loading coordinates required data, missing ranges, and non-analysis tabs', async (t) => {
  await t.mock.module('@/utils', {
    namedExports: {
      formatLocalizedDate: () => '',
    },
  })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')

  const sessionLoads = createDeferredLoads<{ id: string } | null>(4)
  const memberLoads = createDeferredLoads<MemberActivity[]>(4)
  const hourlyLoads = createDeferredLoads<HourlyActivity[]>(4)
  const dailyLoads = createDeferredLoads<DailyActivity[]>(4)
  const typeLoads = createDeferredLoads<Array<{ type: MessageType; count: number }>>(4)
  let sessionLoadIndex = 0
  let analysisLoadIndex = 0

  registerAdapter('data', {
    getSession: () => sessionLoads[sessionLoadIndex++]!.promise,
    getMemberActivity: () => memberLoads[analysisLoadIndex]!.promise,
    getHourlyActivity: () => hourlyLoads[analysisLoadIndex]!.promise,
    getDailyActivity: () => dailyLoads[analysisLoadIndex]!.promise,
    getMessageTypeDistribution: () => typeLoads[analysisLoadIndex++]!.promise,
  } as unknown as DataAdapter)

  t.mock.method(console, 'warn', () => undefined)
  const scope = effectScope()
  t.after(() => scope.stop())
  const route = reactive({
    name: 'group-chat',
    params: { id: 'session-one' },
    query: {},
  }) as unknown as RouteLocationNormalizedLoaded
  const router = { replace: async () => undefined } as unknown as Router
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route,
      router,
      defaultTab: 'insights',
      validTabIds: ['insights', 'ranking', 'ai-chat'],
    })
  )!

  const firstAnalysisLoad = page.loadAnalysisData()
  memberLoads[0]!.resolve([createMember('session-one')])
  hourlyLoads[0]!.resolve([])
  dailyLoads[0]!.resolve([])
  typeLoads[0]!.resolve([])
  await firstAnalysisLoad

  assert.equal(page.session.value?.id ?? null, null)
  assert.equal(page.isSessionSwitching.value, true)

  sessionLoads[0]!.resolve({ id: 'session-one' })
  await flushPromises()

  assert.equal(page.session.value?.id, 'session-one')
  assert.equal(page.isSessionSwitching.value, false)

  route.params.id = 'session-two'
  await nextTick()
  sessionLoads[1]!.resolve({ id: 'session-two' })
  await flushPromises()

  assert.equal(page.session.value?.id, 'session-two')
  assert.equal(page.isSessionSwitching.value, true)

  const secondAnalysisLoad = page.loadAnalysisData()
  memberLoads[1]!.resolve([createMember('session-two')])
  hourlyLoads[1]!.resolve([])
  dailyLoads[1]!.resolve([])
  typeLoads[1]!.resolve([])
  await secondAnalysisLoad

  assert.equal(page.memberActivity.value[0]?.name, 'session-two')
  assert.equal(page.isSessionSwitching.value, false)

  route.params.id = 'session-three'
  await nextTick()
  sessionLoads[2]!.resolve({ id: 'session-three' })
  await flushPromises()

  assert.equal(page.isSessionSwitching.value, true)
  page.handleTimeRangeInitialized(false)
  memberLoads[2]!.resolve([createMember('session-three')])
  hourlyLoads[2]!.resolve([])
  dailyLoads[2]!.resolve([])
  typeLoads[2]!.resolve([])
  await flushPromises()

  assert.equal(page.memberActivity.value[0]?.name, 'session-three')
  assert.equal(page.isSessionSwitching.value, false)

  page.activeTab.value = 'ranking'
  await nextTick()

  assert.equal(page.isLoading.value, false)
  assert.equal(analysisLoadIndex, 3)

  page.activeTab.value = 'ai-chat'
  await nextTick()
  route.query.tab = 'ai-chat'
  route.params.id = 'session-four'
  await nextTick()
  sessionLoads[3]!.resolve({ id: 'session-four' })
  await flushPromises()

  assert.equal(page.isSessionSwitching.value, false)
  assert.equal(page.isLoading.value, false)
  page.timeRangeValue.value = {
    startTs: 1,
    endTs: 2,
    displayLabel: 'test',
    isFullRange: false,
    state: { mode: 'custom', customStart: '1970-01-01', customEnd: '1970-01-01' },
  }
  await nextTick()

  assert.equal(analysisLoadIndex, 3)

  page.timeRangeValue.value = null
  page.activeTab.value = 'insights'
  await nextTick()

  assert.equal(page.isLoading.value, true)
  assert.equal(analysisLoadIndex, 3)

  page.handleTimeRangeInitialized(false)
  assert.equal(analysisLoadIndex, 4)

  memberLoads[3]!.resolve([createMember('session-four')])
  hourlyLoads[3]!.resolve([])
  dailyLoads[3]!.resolve([])
  typeLoads[3]!.resolve([])
  await flushPromises()

  assert.equal(page.memberActivity.value[0]?.name, 'session-four')
  assert.equal(page.isLoading.value, false)
})

test('an append refreshes session details and analytics with the reinitialized selection, including unchanged dates', async (t) => {
  await t.mock.module('@/utils', { namedExports: { formatLocalizedDate: () => '' } })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')
  const store = (await import('@/stores/session')).useSessionStore()
  const start = new Date(2025, 11, 30).getTime() / 1000
  const messages = [start, start + 86400]
  let analyses = 0
  registerAdapter('data', {
    getSessions: async () => [{ id: 'append', messageCount: messages.length }],
    renameSession: async () => true,
    getSession: async () => ({ id: 'append', messageCount: messages.length }),
    getMemberActivity: async (_id: string, filter: { endTs: number }) => [
      { ...createMember('Alice'), messageCount: messages.filter((ts) => ts <= filter.endTs).length },
    ],
    getHourlyActivity: async () => [],
    getDailyActivity: async () => [],
    getMessageTypeDistribution: async () => {
      analyses++
      return []
    },
  } as unknown as DataAdapter)
  t.mock.method(console, 'warn', () => undefined)
  const scope = effectScope()
  t.after(() => scope.stop())
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route: reactive({
        name: 'group-chat',
        params: { id: 'append' },
        query: {},
      }) as unknown as RouteLocationNormalizedLoaded,
      router: { replace: async () => undefined } as unknown as Router,
      defaultTab: 'insights',
      validTabIds: ['insights'],
    })
  )!
  const all = {
    startTs: start,
    endTs: messages[1],
    displayLabel: 'All',
    isFullRange: true,
    state: { mode: 'recent', recentDays: 0 },
  } as const
  page.timeRangeValue.value = all
  await flushPromises()
  assert.equal(page.memberActivity.value[0].messageCount, 2)

  // Model the picker emitting its resolved selection only when the page asks it to reload.
  scope.run(() =>
    watch(page.timeSelectVersion, () => {
      const selection = page.timeRangeValue.value!
      page.timeRangeValue.value = selection.isFullRange
        ? { ...selection, endTs: Math.max(...messages) }
        : { ...selection }
    })
  )
  await store.renameSession('append', 'New title')
  await store.refreshSessionData(['other'])
  await flushPromises()
  assert.equal(analyses, 1)
  messages.push(start + 2 * 86400)
  await store.refreshSessionData(['append', 'append'])
  await flushPromises()
  assert.equal(page.session.value?.messageCount, 3)
  assert.equal(page.memberActivity.value[0].messageCount, 3)

  const fixed = {
    ...all,
    isFullRange: false,
    state: { mode: 'custom', customStart: '2025-12-30', customEnd: '2025-12-31' },
  } as const
  page.timeRangeValue.value = fixed
  await flushPromises()
  assert.equal(page.memberActivity.value[0].messageCount, 2)
  messages.push(start + 1, start + 3 * 86400)
  await store.refreshSessionData(['append'])
  await flushPromises()
  assert.equal(analyses, 4)
  assert.equal(page.session.value?.messageCount, 5)
  assert.equal(page.memberActivity.value[0].messageCount, 3)
  assert.deepEqual(page.timeFilter.value, { startTs: start, endTs: start + 86400 })
})

test('unrelated writes allow analytics to finish and a matching write waits for fresh bounds even without dates', async (t) => {
  await t.mock.module('@/utils', { namedExports: { formatLocalizedDate: () => '' } })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')
  const { withAnalyticsRequestEpoch } = await import('@/services/utils/http')
  const store = (await import('@/stores/session')).useSessionStore()
  const scope = effectScope()
  t.after(() => scope.stop())
  const slow = createDeferred<MemberActivity[]>()
  const signals: AbortSignal[] = []
  registerAdapter('data', {
    getSessions: async () => [{ id: 'a' }, { id: 'b' }],
    getSession: async () => ({ id: 'b' }),
    getMemberActivity: () =>
      withAnalyticsRequestEpoch(async (signal) => {
        signals.push(signal)
        return signals.length === 1 ? slow.promise : [createMember('updated')]
      }),
    getHourlyActivity: async () => [],
    getDailyActivity: async () => [],
    getMessageTypeDistribution: async () => [],
    setOwnerAndApplyProfile: async () => ({
      ownerId: 'me',
      updatedSessionIds: ['b'],
      updatedSessionOwnerIds: { b: 'me-b' },
    }),
  })
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route: reactive({
        name: 'group-chat',
        params: { id: 'b' },
        query: {},
      }) as unknown as RouteLocationNormalizedLoaded,
      router: { replace: async () => undefined } as unknown as Router,
      defaultTab: 'insights',
      validTabIds: ['insights', 'ranking'],
    })
  )!
  await flushPromises()
  page.handleTimeRangeInitialized(false)
  await store.refreshSessionData(['a'])
  assert.equal(signals[0].aborted, false)
  slow.resolve([createMember('initial')])
  await flushPromises()
  assert.equal(page.memberActivity.value[0].name, 'initial')
  await store.setOwnerAndApplyProfile('a', 'me')
  assert.equal(page.session.value?.ownerId, 'me-b')
  assert.equal(signals[0].aborted, true)
  assert.equal(signals.length, 1)
  page.handleTimeRangeInitialized(false)
  await flushPromises()
  assert.equal(signals.length, 2)
  assert.equal(page.memberActivity.value[0].name, 'updated')
  page.activeTab.value = 'ranking'
  await nextTick()
  const previousFilter = page.rankingFilter.value
  await store.refreshSessionData(null)
  assert.equal(page.rankingFilter.value, previousFilter)
  page.handleTimeRangeInitialized(false)
  assert.notEqual(page.rankingFilter.value, previousFilter)
  assert.equal(signals.length, 2)
})

test('returning to insights reuses unchanged analytics and reloads invalidated data', async (t) => {
  await t.mock.module('@/utils', {
    namedExports: {
      formatLocalizedDate: () => '',
    },
  })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')

  let analysisLoadCount = 0
  registerAdapter('data', {
    getSessions: async () => [{ id: 'session-one' }],
    getSession: async () => ({ id: 'session-one' }),
    getMemberActivity: async () => [createMember('session-one')],
    getHourlyActivity: async () => [],
    getDailyActivity: async () => [],
    getMessageTypeDistribution: async () => {
      analysisLoadCount++
      return []
    },
  } as unknown as DataAdapter)

  t.mock.method(console, 'warn', () => undefined)
  const scope = effectScope()
  t.after(() => scope.stop())
  const route = reactive({
    name: 'group-chat',
    params: { id: 'session-one' },
    query: {},
  }) as unknown as RouteLocationNormalizedLoaded
  const router = { replace: async () => undefined } as unknown as Router
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route,
      router,
      defaultTab: 'ai-chat',
      validTabIds: ['insights', 'ai-chat'],
    })
  )!

  page.timeRangeValue.value = {
    startTs: 1,
    endTs: 2,
    displayLabel: 'test',
    isFullRange: false,
    state: { mode: 'custom', customStart: '1970-01-01', customEnd: '1970-01-01' },
  }
  await nextTick()

  page.activeTab.value = 'insights'
  await flushPromises()

  assert.equal(analysisLoadCount, 1)
  assert.equal(page.isLoading.value, false)

  page.timeRangeValue.value = {
    ...page.timeRangeValue.value!,
    state: { ...page.timeRangeValue.value!.state },
  }
  await flushPromises()

  assert.equal(analysisLoadCount, 1)
  assert.equal(page.isLoading.value, false)

  page.activeTab.value = 'ai-chat'
  await nextTick()
  page.activeTab.value = 'insights'
  await flushPromises()

  assert.equal(analysisLoadCount, 1)
  assert.equal(page.isLoading.value, false)

  page.activeTab.value = 'ai-chat'
  await nextTick()
  const store = (await import('@/stores/session')).useSessionStore()
  await store.refreshSessionData(['session-one'])
  assert.equal(analysisLoadCount, 1)

  page.activeTab.value = 'insights'
  await flushPromises()
  assert.equal(analysisLoadCount, 1)
  page.timeRangeValue.value = { ...page.timeRangeValue.value! }
  await flushPromises()

  assert.equal(analysisLoadCount, 2)
  assert.equal(page.isLoading.value, false)

  page.timeRangeValue.value = {
    ...page.timeRangeValue.value!,
    startTs: 3,
  }
  await flushPromises()

  assert.equal(analysisLoadCount, 3)
  assert.equal(page.isLoading.value, false)
})

test('selecting a member narrows every overview total without narrowing session-wide views', async (t) => {
  await t.mock.module('@/utils', { namedExports: { formatLocalizedDate: () => '' } })
  const { useSessionAnalysisPageBase } = await import('./useSessionAnalysisPageBase')
  const members = [createMember('A'), { ...createMember('B'), memberId: 2 }]
  const rows = (filter: TimeFilter) =>
    members.filter((member) => !filter.memberId || member.memberId === filter.memberId)
  registerAdapter('data', {
    getSession: async () => ({ id: 'member-overview' }),
    getMemberActivity: async (_id: string, filter: TimeFilter) => rows(filter),
    getHourlyActivity: async (_id: string, filter: TimeFilter) => [{ hour: 10, messageCount: rows(filter).length }],
    getDailyActivity: async (_id: string, filter: TimeFilter) => [
      { date: '2026-01-01', messageCount: rows(filter).length },
    ],
    getMessageTypeDistribution: async (_id: string, filter: TimeFilter) => [
      { type: MessageType.TEXT, count: rows(filter).length },
    ],
  } as unknown as DataAdapter)

  t.mock.method(console, 'warn', () => undefined)
  const scope = effectScope()
  t.after(() => scope.stop())
  const memberId = ref<number | null>(null)
  const page = scope.run(() =>
    useSessionAnalysisPageBase({
      route: reactive({
        name: 'group-chat',
        params: { id: 'member-overview' },
        query: {},
      }) as unknown as RouteLocationNormalizedLoaded,
      router: { replace: async () => undefined } as unknown as Router,
      defaultTab: 'insights',
      validTabIds: ['insights', 'ranking'],
      overviewMemberId: memberId,
    })
  )!
  const range = { startTs: 1767225600, endTs: 1767311999 }
  page.timeRangeValue.value = {
    ...range,
    displayLabel: '2026',
    isFullRange: false,
    state: { mode: 'year', year: 2026 },
  }
  await flushPromises()
  for (const selection of [2, null]) {
    memberId.value = selection
    await flushPromises()
    const expected = selection ? 1 : 2
    assert.deepEqual(page.timeFilter.value, range)
    assert.deepEqual(
      page.memberActivity.value.map((m) => m.name),
      selection ? ['B'] : ['A', 'B']
    )
    assert.equal(page.hourlyActivity.value[0]?.messageCount, expected)
    assert.equal(page.dailyActivity.value[0]?.messageCount, expected)
    assert.equal(page.messageTypes.value[0]?.count, expected)
  }
})
