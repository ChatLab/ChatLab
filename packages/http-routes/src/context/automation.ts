export interface AutomationDataSourceLike {
  id: string
  accountKey?: string
  sessions: Array<{ id: string; targetSessionId?: string | null }>
}

export interface AutomationRouteContext {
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
    addConnector: (source: {
      name?: string
      connectorId: string
      accountKey: string
      syncMode?: 'manual' | 'scheduled'
      intervalMinutes: number
      pullLimit?: number
    }) => AutomationDataSourceLike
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
    removeSession: (sourceId: string, sessionId: string) => { targetSessionId?: string | null } | null | undefined
  }
  pullEngine: {
    isConnectorAvailable: (id: string) => boolean
    cancelConnectorPulls: (sourceId: string, sessionId?: string) => Promise<number>
    triggerAddedSessions: (sourceId: string, sessions: Array<{ id: string }>) => Promise<void>
    triggerPull: (sourceId: string, sessionId?: string) => Promise<unknown>
    triggerPullAll: (sourceId: string) => Promise<unknown>
    getProgress: () => unknown[]
  }
  serverInfo?: { port: number; host: string; socket?: string; token: string }
  deleteSessionData?: (sessionId: string) => void
  reloadTimer?: (sourceId: string, immediate?: boolean) => void
  stopTimer?: (sourceId: string) => void
}

export interface AutomationRouteHostContext {
  automation?: AutomationRouteContext
}
