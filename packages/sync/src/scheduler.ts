/**
 * @openchatlab/sync — Timer-based pull scheduler
 *
 * Manages one timer per DataSource; each tick pulls all ImportSessions.
 * Pure setInterval logic, no platform dependencies.
 */

import { isConnectorSource, NOOP_LOGGER } from './types'
import type { DataSource, SyncLogger } from './types'
import type { DataSourceManager } from './data-source-manager'
import type { PullEngine } from './pull-engine'

export interface SchedulerOptions {
  dsManager: DataSourceManager
  pullEngine: PullEngine
  logger?: SyncLogger
}

export function createScheduler({ dsManager, pullEngine, logger = NOOP_LOGGER }: SchedulerOptions) {
  const timers = new Map<string, ReturnType<typeof setInterval>>()
  let initialized = false
  let stopped = false
  function canSchedule(ds: DataSource): boolean {
    return (
      ds.enabled &&
      ds.syncMode === 'scheduled' &&
      ds.intervalMinutes >= 1 &&
      ds.sessions.length > 0 &&
      (!isConnectorSource(ds) || pullEngine.isConnectorAvailable(ds.connectorId))
    )
  }

  function startTimer(ds: DataSource, skipInitialPull = false): void {
    stopTimer(ds.id)
    if (stopped || !canSchedule(ds)) return

    const intervalMs = ds.intervalMinutes * 60 * 1000

    if (!skipInitialPull) {
      pullEngine.pullAllSessions(ds).catch((err) => {
        logger.error('[Pull] Initial pull failed', err)
      })
    }

    const timer = setInterval(() => {
      if (stopped || timers.get(ds.id) !== timer) return
      try {
        const current = dsManager.loadAll().find((s) => s.id === ds.id)
        if (!current || !canSchedule(current)) {
          stopTimer(ds.id)
          return
        }
        pullEngine.pullAllSessions(current).catch((err) => {
          logger.error('[Pull] Scheduled pull failed', err)
        })
      } catch (err) {
        stopTimer(ds.id)
        logger.error('[Pull] Scheduled pull stopped because data source config could not be loaded', err)
      }
    }, intervalMs)

    timers.set(ds.id, timer)
    logger.info(
      '[Pull] Timer started for ' +
        ds.id +
        ' (' +
        ds.sessions.length +
        ' sessions, every ' +
        ds.intervalMinutes +
        'min)'
    )
  }

  function stopTimer(id: string): void {
    const timer = timers.get(id)
    if (timer) {
      clearInterval(timer)
      timers.delete(id)
    }
  }

  function start(): void {
    if (initialized || stopped) return
    let sources: DataSource[]
    try {
      sources = dsManager.loadAll()
    } catch (err) {
      logger.error('[Pull] Scheduler not started because data source config could not be loaded', err)
      return
    }
    initialized = true
    for (const ds of sources) startTimer(ds)

    logger.info(`[Pull] Initialized with ${timers.size} active sources`)
  }

  function stopAllTimers(): void {
    stopped = true
    for (const [id] of timers) {
      stopTimer(id)
    }
    initialized = false
    logger.info('[Pull] All timers stopped')
  }

  function reloadTimer(dsId: string, skipInitialPull = false): void {
    if (!initialized || stopped) return
    stopTimer(dsId)
    const ds = dsManager.loadAll().find((s) => s.id === dsId)
    if (ds && ds.enabled) {
      startTimer(ds, skipInitialPull)
    }
  }

  return { start, stopAllTimers, stopTimer, reloadTimer }
}
