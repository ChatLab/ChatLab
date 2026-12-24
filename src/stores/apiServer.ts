/**
 * ChatLab API 服务状态 Store (hierarchical data source model)
 *
 * Supports dual transport:
 * - Electron: window.apiServerApi (IPC)
 * - CLI Web: HTTP fetch to /_web/automation/* endpoints
 */

import { ref, computed, shallowReactive, onScopeDispose } from 'vue'
import { defineStore } from 'pinia'
import { IS_ELECTRON } from '@/utils/platform'
import { useSessionStore } from './session'
import { useSessionIndexService } from '@/services/session-index/service'
import { getSessionGapThreshold } from '@/composables/useUiConfig'
import { fetchWithAuth } from '@/services/utils/http'
import { reportError } from '@/services/log-report'
import { createSyncResultPoller, getSyncWrites, type SyncResultPollerOptions } from './syncResultPolling'
import { useConnectorStore } from './connectors'

export interface ApiServerConfig {
  enabled: boolean
  port: number
  socket?: string
  token: string
  createdAt: number
}

export interface ApiServerStatus {
  running: boolean
  port: number | null
  startedAt: number | null
  error: string | null
}

export interface ImportSession {
  id: string
  name: string
  remoteSessionId: string
  targetSessionId: string
  lastPullAt: number
  lastStatus: 'idle' | 'success' | 'error'
  lastError: string
  lastNewMessages: number
}

export interface DataSource {
  id: string
  name: string
  baseUrl: string
  token: string
  intervalMinutes: number
  pullLimit: number
  enabled: boolean
  createdAt: number
  sessions: ImportSession[]
}

export interface RemoteSession {
  id: string
  name: string
  platform: string
  type: string
  messageCount?: number
  memberCount?: number
  lastMessageAt?: number
}

export interface RemoteSessionDiscoveryPage {
  hasMore: boolean
  nextCursor?: string
}

export interface RemoteSessionDiscoveryResult {
  sessions: RemoteSession[]
  page?: RemoteSessionDiscoveryPage
}

// ==================== Transport abstraction ====================

interface ApiTransport {
  getConfig(): Promise<ApiServerConfig>
  getStatus(): Promise<ApiServerStatus>
  setEnabled(enabled: boolean): Promise<ApiServerStatus>
  setPort(port: number): Promise<ApiServerStatus>
  regenerateToken(): Promise<ApiServerConfig>
  onStartupError(cb: (data: { error: string }) => void): () => void
  getDataSources(): Promise<DataSource[]>
  addDataSource(partial: {
    name?: string
    baseUrl: string
    token: string
    intervalMinutes: number
    pullLimit?: number
  }): Promise<DataSource>
  updateDataSource(
    id: string,
    updates: Partial<Pick<DataSource, 'name' | 'baseUrl' | 'token' | 'intervalMinutes' | 'pullLimit' | 'enabled'>>
  ): Promise<DataSource | null>
  deleteDataSource(id: string): Promise<boolean>
  addImportSessions(
    sourceId: string,
    sessions: Array<{ name: string; remoteSessionId: string }>
  ): Promise<ImportSession[]>
  removeImportSession(sourceId: string, sessionId: string, deleteData?: boolean): Promise<boolean>
  triggerPull(sourceId: string, sessionId?: string): Promise<{ success: boolean; error?: string }>
  triggerPullAll(sourceId: string): Promise<{ success: boolean; error?: string }>
  onPullResult(cb: SyncResultPollerOptions['onResult']): ReturnType<typeof createSyncResultPoller>
  fetchRemoteSessions(
    baseUrl: string,
    token?: string,
    query?: { keyword?: string; limit?: number; cursor?: string }
  ): Promise<RemoteSessionDiscoveryResult>
}

function createElectronTransport(): ApiTransport {
  const api = window.apiServerApi
  const http = createWebTransport()
  return {
    getConfig: () => api.getConfig(),
    getStatus: () => api.getStatus(),
    setEnabled: (enabled) => api.setEnabled(enabled),
    setPort: (port) => api.setPort(port),
    regenerateToken: () => api.regenerateToken(),
    onStartupError: (cb) => api.onStartupError(cb),
    getDataSources: () => http.getDataSources(),
    addDataSource: (partial) => http.addDataSource(partial),
    updateDataSource: (id, updates) => http.updateDataSource(id, updates),
    deleteDataSource: (id) => http.deleteDataSource(id),
    addImportSessions: (sourceId, sessions) => http.addImportSessions(sourceId, sessions),
    removeImportSession: (sourceId, sessionId, deleteData?) =>
      http.removeImportSession(sourceId, sessionId, deleteData),
    triggerPull: (sourceId, sessionId?) => http.triggerPull(sourceId, sessionId),
    triggerPullAll: (sourceId) => http.triggerPullAll(sourceId),
    onPullResult: (cb) => http.onPullResult(cb),
    fetchRemoteSessions: (baseUrl, token?, query?) => http.fetchRemoteSessions(baseUrl, token, query),
  }
}

function createWebTransport(): ApiTransport {
  const noop = () => () => {}

  async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
    const resp = await fetchWithAuth(url, options)
    if (!resp.ok) {
      const body = await resp.json().catch(() => ({}))
      const errorBody = body as { error?: unknown; partial?: boolean }
      const errorMessage =
        typeof errorBody.error === 'string'
          ? errorBody.error
          : typeof errorBody.error === 'object' &&
              errorBody.error &&
              'message' in errorBody.error &&
              typeof errorBody.error.message === 'string'
            ? errorBody.error.message
            : `HTTP ${resp.status}`
      throw Object.assign(new Error(errorMessage), { status: resp.status, partial: errorBody.partial })
    }
    return resp.json()
  }

  return {
    getConfig: () => fetchJson('/_web/automation/config'),

    getStatus: async () => ({
      running: true,
      port: null,
      startedAt: null,
      error: null,
    }),

    setEnabled: async () => ({
      running: true,
      port: null,
      startedAt: null,
      error: null,
    }),

    setPort: async () => ({
      running: true,
      port: null,
      startedAt: null,
      error: null,
    }),

    regenerateToken: async () => fetchJson('/_web/automation/config'),

    onStartupError: noop,

    getDataSources: () => fetchJson('/_web/automation/data-sources'),

    addDataSource: (partial) =>
      fetchJson('/_web/automation/data-sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      }),

    updateDataSource: (id, updates) =>
      fetchJson(`/_web/automation/data-sources/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      }),

    deleteDataSource: async (id) => {
      const result = await fetchJson<{ success: boolean }>(`/_web/automation/data-sources/${id}`, {
        method: 'DELETE',
      })
      return result.success
    },

    addImportSessions: (sourceId, sessions) =>
      fetchJson(`/_web/automation/data-sources/${sourceId}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessions }),
      }),

    removeImportSession: async (sourceId, sessionId, deleteData?) => {
      const qs = deleteData ? '?deleteData=true' : ''
      const result = await fetchJson<{ success: boolean }>(
        `/_web/automation/data-sources/${sourceId}/sessions/${sessionId}${qs}`,
        { method: 'DELETE' }
      )
      return result.success
    },

    triggerPull: (sourceId, sessionId?) =>
      fetchJson(`/_web/automation/data-sources/${sourceId}/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      }),

    triggerPullAll: (sourceId) => fetchJson(`/_web/automation/data-sources/${sourceId}/pull-all`, { method: 'POST' }),

    onPullResult: (cb) =>
      createSyncResultPoller({
        loadDataSources: () => fetchJson('/_web/automation/data-sources?kind=all'),
        onResult: cb,
      }),

    fetchRemoteSessions: async (baseUrl, token?, query?) => {
      const params = new URLSearchParams({ baseUrl })
      if (token) params.set('token', token)
      if (query?.keyword) params.set('keyword', query.keyword)
      if (query?.limit) params.set('limit', String(query.limit))
      if (query?.cursor) params.set('cursor', query.cursor)
      return fetchJson(`/_web/automation/remote-sessions?${params}`)
    },
  }
}

function getTransport(): ApiTransport {
  if (IS_ELECTRON && typeof window !== 'undefined' && window.apiServerApi) {
    return createElectronTransport()
  }
  return createWebTransport()
}

// ==================== Store ====================

export const useApiServerStore = defineStore('apiServer', () => {
  const transport = getTransport()

  const config = ref<ApiServerConfig>({
    enabled: false,
    port: 3110,
    token: '',
    createdAt: 0,
  })

  const status = ref<ApiServerStatus>({
    running: false,
    port: null,
    startedAt: null,
    error: null,
  })

  const loading = ref(false)
  const dataSources = ref<DataSource[]>([])
  const activePulls = shallowReactive(new Set<string[]>())
  const pullingIds = computed(() => new Set([...activePulls].flat()))
  const syncProgress = ref<Map<string, { current: number; pages: number }>>(new Map())
  const available = computed(() => true)

  const isRunning = computed(() => status.value.running)
  const hasError = computed(() => !!status.value.error)
  const isPortInUse = computed(() => status.value.error?.startsWith('PORT_IN_USE') ?? false)
  const isWebMode = computed(() => !IS_ELECTRON)

  async function fetchConfig() {
    try {
      config.value = await transport.getConfig()
    } catch (err) {
      console.error('[ApiServerStore] Failed to fetch config:', err)
    }
  }

  async function fetchStatus() {
    try {
      status.value = await transport.getStatus()
    } catch (err) {
      console.error('[ApiServerStore] Failed to fetch status:', err)
    }
  }

  async function refresh() {
    await Promise.all([fetchConfig(), fetchStatus(), fetchDataSources()])
  }

  async function setEnabled(enabled: boolean) {
    loading.value = true
    try {
      status.value = await transport.setEnabled(enabled)
      await fetchConfig()
    } catch (err) {
      console.error('[ApiServerStore] Failed to set enabled:', err)
    } finally {
      loading.value = false
    }
  }

  async function setPort(port: number) {
    loading.value = true
    try {
      status.value = await transport.setPort(port)
      await fetchConfig()
    } catch (err) {
      console.error('[ApiServerStore] Failed to set port:', err)
    } finally {
      loading.value = false
    }
  }

  async function regenerateToken() {
    try {
      config.value = await transport.regenerateToken()
    } catch (err) {
      console.error('[ApiServerStore] Failed to regenerate token:', err)
    }
  }

  function listenStartupError() {
    return transport.onStartupError((data) => {
      status.value.error = data.error
      status.value.running = false
    })
  }

  // ==================== 数据源管理 ====================

  let sourceRequest = 0
  async function fetchDataSources() {
    const request = ++sourceRequest
    try {
      const sources = await transport.getDataSources()
      if (request === sourceRequest) dataSources.value = sources
      return sources
    } catch (err) {
      console.error('[ApiServerStore] Failed to fetch data sources:', err)
      return undefined
    }
  }

  async function addDataSource(partial: {
    name?: string
    baseUrl: string
    token: string
    intervalMinutes: number
    pullLimit?: number
  }) {
    try {
      const ds = await transport.addDataSource(partial)
      dataSources.value.push(ds)
      return ds
    } catch (err) {
      console.error('[ApiServerStore] Failed to add data source:', err)
      return null
    }
  }

  async function updateDataSource(
    id: string,
    updates: Partial<Pick<DataSource, 'name' | 'baseUrl' | 'token' | 'intervalMinutes' | 'pullLimit' | 'enabled'>>
  ) {
    try {
      const ds = await transport.updateDataSource(id, updates)
      if (ds) {
        const idx = dataSources.value.findIndex((s) => s.id === id)
        if (idx !== -1) dataSources.value[idx] = ds
      }
      return ds
    } catch (err) {
      console.error('[ApiServerStore] Failed to update data source:', err)
      return null
    }
  }

  type RemovalResult = 'success' | 'busy' | 'failed' | 'partial'

  async function deleteDataSource(id: string): Promise<RemovalResult> {
    try {
      const ok = await transport.deleteDataSource(id)
      if (ok) {
        dataSources.value = dataSources.value.filter((s) => s.id !== id)
      }
      return ok ? 'success' : 'failed'
    } catch (err) {
      if ((err as { status?: number }).status === 409) return 'busy'
      console.error('[ApiServerStore] Failed to delete data source:', err)
      return 'failed'
    }
  }

  // ==================== 导入会话管理 ====================

  async function addImportSessions(sourceId: string, sessions: Array<{ name: string; remoteSessionId: string }>) {
    try {
      await preparePull(sourceId)
      const added = await transport.addImportSessions(sourceId, sessions)
      await fetchDataSources()
      if (added.length > 0) {
        pollDataSourceUpdates(
          sourceId,
          added.map((s) => s.id)
        )
      }
      return added
    } catch (err) {
      console.error('[ApiServerStore] Failed to add import sessions:', err)
      return []
    }
  }

  let progressTimer: ReturnType<typeof setInterval> | undefined
  let fetchingProgress = false
  const subscriptionTimers = new Set<ReturnType<typeof setInterval>>()

  function trackPull(ids: string[]) {
    activePulls.add(ids)
    if (isWebMode.value && !progressTimer) progressTimer = setInterval(fetchSyncProgress, 3000)
    return () => {
      activePulls.delete(ids)
      for (const id of ids) {
        if (!pullingIds.value.has(id)) syncProgress.value.delete(id)
      }
      if (!activePulls.size && progressTimer) {
        clearInterval(progressTimer)
        progressTimer = undefined
      }
    }
  }

  // Newly added subscriptions start on the server. Keep their completion check separate
  // from the single CLI Web progress request shared by all visible tasks.
  function pollDataSourceUpdates(sourceId: string, sessionIds: string[], maxAttempts = 24, intervalMs = 5000) {
    const finish = trackPull(sessionIds)
    let attempt = 0
    let checking = false
    const timer = setInterval(async () => {
      if (checking) return
      checking = true
      attempt++
      const sources = await fetchDataSources()
      checking = false
      if (!subscriptionTimers.has(timer)) return
      const ds = sources?.find((s) => s.id === sourceId)
      const pending = ds?.sessions.some((s) => sessionIds.includes(s.id) && s.lastStatus === 'idle')
      if (attempt < maxAttempts && (!sources || pending)) return
      clearInterval(timer)
      subscriptionTimers.delete(timer)
      finish()
      await checkPullResults()
    }, intervalMs)
    subscriptionTimers.add(timer)
  }

  async function fetchSyncProgress() {
    if (fetchingProgress || !activePulls.size) return
    fetchingProgress = true
    const tasks = [...activePulls]
    try {
      const response = await fetchWithAuth('/_web/automation/sync-progress')
      if (!response.ok) return
      const list: Array<{ sessionId: string; current: number; pages: number; done: boolean }> = await response.json()
      // A task can finish and restart with the same subscription ID while the request is in flight.
      const ids = new Set(tasks.filter((task) => activePulls.has(task)).flat())
      for (const id of ids) syncProgress.value.delete(id)
      for (const item of list) {
        if (!item.done && ids.has(item.sessionId)) {
          syncProgress.value.set(item.sessionId, { current: item.current, pages: item.pages })
        }
      }
    } catch {
      // A transient progress failure does not end a pull.
    } finally {
      fetchingProgress = false
    }
  }

  async function removeImportSession(
    sourceId: string,
    sessionId: string,
    deleteData?: boolean
  ): Promise<RemovalResult> {
    let result: RemovalResult = 'success'
    try {
      if (!(await transport.removeImportSession(sourceId, sessionId, deleteData))) return 'failed'
    } catch (err) {
      const response = err as { status?: number; partial?: boolean }
      if (response.status === 409) return 'busy'
      console.error('[ApiServerStore] Failed to remove import session:', err)
      if (!response.partial) return 'failed'
      result = 'partial'
    }
    await Promise.all([fetchDataSources(), deleteData && useSessionStore().loadSessions()])
    return result
  }

  // ==================== 同步 ====================

  let resultPoller: ReturnType<typeof createSyncResultPoller> | undefined

  async function preparePull(sourceId: string) {
    const source =
      dataSources.value.find((item) => item.id === sourceId) ??
      useConnectorStore().sources.find((item) => item.id === sourceId)
    await resultPoller?.ensureBaseline(source ?? { id: sourceId, sessions: [] })
  }

  async function checkPullResults() {
    await resultPoller?.check()
  }

  async function runPull(
    sourceId: string,
    sessionId: string | undefined,
    request: () => Promise<{ success: boolean; error?: string }>
  ) {
    const source = dataSources.value.find((item) => item.id === sourceId)
    const finish = trackPull(sessionId ? [sessionId] : [sourceId, ...(source?.sessions.map((s) => s.id) ?? [])])
    try {
      await preparePull(sourceId)
      return await request()
    } catch (err) {
      console.error('[ApiServerStore] Failed to trigger pull:', err)
      return { success: false, error: String(err) }
    } finally {
      finish()
      // Even an unsuccessful batch can have committed earlier pages.
      await checkPullResults()
    }
  }

  function triggerPull(sourceId: string, sessionId?: string) {
    return runPull(sourceId, sessionId, () => transport.triggerPull(sourceId, sessionId))
  }

  function triggerPullAll(sourceId: string) {
    return runPull(sourceId, undefined, () => transport.triggerPullAll(sourceId))
  }

  function listenPullResult() {
    resultPoller?.stop()
    const listener = transport.onPullResult(async (changes) => {
      const connectors = useConnectorStore()
      const { targets, unknownTarget } = getSyncWrites(changes)
      const refreshSources = Promise.all([
        fetchDataSources(),
        connectors.loadSources().catch(() => reportError('Could not refresh connector subscriptions')),
      ])
      const bindingChanged = changes.some(
        ({ session, previous }) => session.targetSessionId !== (previous?.targetSessionId ?? '')
      )
      if (targets.length || unknownTarget || bindingChanged) {
        const sessions = useSessionStore()
        await sessions.loadSessions()
        if (resultPoller !== listener) return
        // A resync can replace a binding. Only index local targets that still exist in a fresh catalog.
        const existing = targets.filter((id) => sessions.loadState !== 'ready' || sessions.getSessionById(id))
        if (existing.length) {
          const indexService = useSessionIndexService()
          const threshold = getSessionGapThreshold()
          await Promise.all(
            existing.map((id) =>
              indexService
                .generateIncremental(id, threshold)
                .catch(() => reportError('Could not update incremental session index'))
            )
          )
        }
        if (resultPoller === listener && (existing.length || unknownTarget)) {
          sessions.invalidateSessionData(unknownTarget ? null : existing)
        }
      }
      await refreshSources
    })
    resultPoller = listener
    return () => {
      listener.stop()
      if (resultPoller === listener) resultPoller = undefined
    }
  }

  onScopeDispose(() => {
    resultPoller?.stop()
    resultPoller = undefined
    clearInterval(progressTimer)
    for (const timer of subscriptionTimers) clearInterval(timer)
    subscriptionTimers.clear()
    activePulls.clear()
    syncProgress.value.clear()
  })

  async function fetchRemoteSessions(
    baseUrl: string,
    token?: string,
    query?: { keyword?: string; limit?: number; cursor?: string }
  ): Promise<RemoteSessionDiscoveryResult> {
    return transport.fetchRemoteSessions(baseUrl, token, query)
  }

  return {
    config,
    status,
    loading,
    dataSources,
    pullingIds,
    syncProgress,
    available,
    isRunning,
    hasError,
    isPortInUse,
    isWebMode,
    fetchConfig,
    fetchStatus,
    refresh,
    setEnabled,
    setPort,
    regenerateToken,
    listenStartupError,
    fetchDataSources,
    addDataSource,
    updateDataSource,
    deleteDataSource,
    addImportSessions,
    removeImportSession,
    triggerPull,
    triggerPullAll,
    listenPullResult,
    preparePull,
    checkPullResults,
    fetchRemoteSessions,
  }
})
