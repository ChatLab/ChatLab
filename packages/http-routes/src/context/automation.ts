import type { AiRouteContext } from './ai'
import type { RuntimeRouteContext } from './runtime'
import type { ServiceRouteContext } from './services'

export interface AutomationDataSourceLike {
  id: string
  connectorId?: string
  accountKey?: string
  sessions: Array<{ id: string; targetSessionId?: string | null }>
}

export interface AutomationRouteContext {
  connectors?: import('@openchatlab/node-runtime').ConnectorSyncProvider
  dsManager: {
    loadAll: () => AutomationDataSourceLike[]
    get: (id: string) => AutomationDataSourceLike | null | undefined
    add: (source: {
      name?: string
      baseUrl: string
      token: string
      intervalMinutes: number
      pullLimit?: number
    }) => unknown
    addConnector: (
      source: {
        name?: string
        connectorId: string
        accountKey: string
        syncMode?: 'manual' | 'scheduled'
        intervalMinutes: number
        pullLimit?: number
      },
      setup?: { id: string; sessions: { name: string; remoteSessionId: string }[]; once: boolean }
    ) => AutomationDataSourceLike
    update: (
      id: string,
      updates: {
        name?: string
        baseUrl?: string
        token?: string
        intervalMinutes?: number
        pullLimit?: number
        enabled?: boolean
        syncMode?: 'manual' | 'scheduled'
      }
    ) => unknown | null
    delete: (id: string) => boolean
    addSessions: (sourceId: string, sessions: Array<{ name: string; remoteSessionId: string }>) => Array<{ id: string }>
    prepareSessionRemoval: (
      sourceId: string,
      sessionId: string
    ) => { targetSessionId?: string | null; commit: () => () => boolean } | null
  }
  pullEngine: {
    isConnectorAvailable: (id: string) => boolean
    withPullsStopped: <T>(sourceId: string, sessionId: string | undefined, remove: () => T | Promise<T>) => Promise<T>
    cancelConnectorPulls: (sourceId: string, sessionId?: string) => Promise<number>
    triggerAddedSessions: (sourceId: string, sessions: Array<{ id: string }>) => Promise<void>
    triggerPull: (sourceId: string, sessionId?: string) => Promise<unknown>
    triggerPullAll: (sourceId: string) => Promise<{ success: boolean; error?: string }>
    getProgress: () => unknown[]
  }
  serverInfo?: { port: number; host: string; socket?: string; token: string }
  reloadTimer?: (sourceId: string, skipInitialPull?: boolean) => void
  stopTimer?: (sourceId: string) => void
}

export interface AutomationRouteHostContext
  extends
    Pick<RuntimeRouteContext, 'sessionAdapter' | 'pathProvider' | 'beforeDeleteSession' | 'isSessionBusy'>,
    Pick<ServiceRouteContext, 'preferencesManager'>,
    Pick<AiRouteContext, 'semanticIndexService'> {
  automation?: AutomationRouteContext
}
