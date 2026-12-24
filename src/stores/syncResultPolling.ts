interface SyncSessionState {
  id: string
  targetSessionId: string
  lastPullAt: number
  lastStatus: 'idle' | 'success' | 'error'
  lastError: string
  lastNewMessages: number
}

interface SyncSourceState {
  id: string
  sessions: SyncSessionState[]
}

export interface SyncResultChange {
  sourceId: string
  session: SyncSessionState
  previous?: SyncSessionState
}

export interface SyncResultPollerOptions {
  loadDataSources: () => Promise<SyncSourceState[]>
  onResult: (changes: SyncResultChange[]) => void | Promise<void>
  intervalMs?: number
  schedule?: (callback: () => void, intervalMs: number) => unknown
  cancelSchedule?: (timer: unknown) => void
}

function changed(previous: SyncSessionState | undefined, session: SyncSessionState) {
  return (
    !previous ||
    previous.lastStatus !== session.lastStatus ||
    previous.lastPullAt !== session.lastPullAt ||
    previous.lastNewMessages !== session.lastNewMessages ||
    previous.targetSessionId !== session.targetSessionId ||
    previous.lastError !== session.lastError
  )
}

// A source outage may only change status and error, leaving the previous message count intact.
// A failed pull can also have committed earlier pages without advancing its cursor.
export function getSyncWrites(changes: SyncResultChange[]) {
  const targets = new Set<string>()
  let unknownTarget = false
  for (const { session, previous } of changes) {
    if (session.lastNewMessages <= 0) continue
    const target = session.targetSessionId.trim()
    const wrote =
      !previous ||
      previous.lastStatus === 'idle' ||
      previous.lastNewMessages !== session.lastNewMessages ||
      session.lastPullAt > previous.lastPullAt ||
      (target && target !== previous.targetSessionId) ||
      (session.lastStatus === 'success' && previous.lastStatus !== 'success')
    if (!wrote) continue
    if (target) targets.add(target)
    else unknownTarget = true
  }
  return { targets: [...targets], unknownTarget }
}

// Timer ticks and explicit pull completions share one baseline, including connector subscriptions.
export function createSyncResultPoller(options: SyncResultPollerOptions) {
  const schedule = options.schedule ?? ((callback, intervalMs) => setInterval(callback, intervalMs))
  const cancelSchedule = options.cancelSchedule ?? ((timer) => clearInterval(timer as ReturnType<typeof setInterval>))
  let previousStates = new Map<string, Map<string, SyncSessionState>>()
  let initialized = false
  let stopped = false
  let current: Promise<void> | undefined
  let queued = false

  async function poll() {
    do {
      queued = false
      try {
        const sources = await options.loadDataSources()
        if (stopped) break
        const next = new Map<string, Map<string, SyncSessionState>>()
        const changes: SyncResultChange[] = []
        for (const source of sources) {
          const baseline = previousStates.get(source.id)
          const snapshot = new Map<string, SyncSessionState>()
          next.set(source.id, snapshot)
          for (const session of source.sessions) {
            const previous = baseline?.get(session.id)
            snapshot.set(session.id, { ...session })
            if ((initialized || baseline) && session.lastStatus !== 'idle' && changed(previous, session)) {
              changes.push({ sourceId: source.id, session, previous })
            }
          }
        }
        if (changes.length) await options.onResult(changes)
        previousStates = next
        initialized = true
      } catch {
        // Preserve the last successful baseline across temporary failures.
      }
    } while (!stopped && queued)
    current = undefined
  }

  function check() {
    if (stopped) return Promise.resolve()
    if (current) queued = true
    else current = poll()
    return current
  }

  void check()
  const timer = schedule(() => {
    if (!current) void check()
  }, options.intervalMs ?? 5000)
  return {
    check,
    async ensureBaseline(source?: SyncSourceState) {
      if (!initialized) await (current ?? check())
      // If the shared read failed, pin just the initiating source as it was before the pull.
      // The first successful read remains a baseline for all other sources.
      if (!initialized && source && !previousStates.has(source.id)) {
        previousStates.set(source.id, new Map(source.sessions.map((session) => [session.id, { ...session }])))
      }
      return initialized
    },
    stop() {
      stopped = true
      cancelSchedule(timer)
    },
  }
}
