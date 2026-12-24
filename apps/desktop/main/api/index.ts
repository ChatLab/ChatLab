import type { FastifyInstance } from 'fastify'
import { app } from 'electron'
import { registerSystemRoutes, registerRestSessionRoutes } from '@openchatlab/http-routes/rest'
import { createServer } from './server'
import { registerImportRoutes } from './routes/import'
import { createDesktopRestSessionProvider } from './rest-session-provider'
import { apiLogger } from './logger'
import type { ConfigManager } from '@openchatlab/sync'
import { getDesktopAppVersion } from '../runtime/compat'

export interface ApiServerStatus {
  running: boolean
  port: number | null
  startedAt: number | null
  error: string | null
}

export function createExternalApi(configManager: ConfigManager) {
  let starting: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  let closed = false
  let requested = false
  let server: FastifyInstance | null = null
  let startedAt: number | null = null
  let lastError: string | null = null
  let runningPort: number | null = null
  function getStatus(): ApiServerStatus {
    return {
      running: server !== null && startedAt !== null,
      port: server !== null && startedAt !== null ? runningPort : null,
      startedAt,
      error: lastError,
    }
  }

  const PORT_FALLBACK_LIMIT = 10

  function start(): Promise<void> {
    if (closed) return Promise.reject(new Error('External API is closing'))
    if (stopping) return stopping.then(() => (!closed && configManager.load().enabled ? start() : undefined))
    requested = true
    if (starting) return starting
    if (server) return Promise.resolve()
    starting = listen().finally(() => {
      starting = undefined
    })
    return starting
  }

  async function listen() {
    const config = configManager.load()
    configManager.ensureToken(config)
    lastError = null

    const preferredPort = config.port
    let lastErr: any

    for (let offset = 0; offset < PORT_FALLBACK_LIMIT; offset++) {
      const port = preferredPort + offset
      if (!requested) return
      const candidate = createServer(() => configManager.load().token)
      try {
        const restSessionProvider = createDesktopRestSessionProvider()
        registerSystemRoutes(candidate, {
          getVersion: () => getDesktopAppVersion(app.getVersion()),
          countSessions: restSessionProvider.countSessions,
        })
        registerRestSessionRoutes(candidate, restSessionProvider)
        registerImportRoutes(candidate)

        await candidate.listen({ port, host: '127.0.0.1' })
        if (!requested) {
          await candidate.close()
          return
        }
        server = candidate
        startedAt = Math.floor(Date.now() / 1000)
        runningPort = port
        if (offset > 0) {
          apiLogger.info(`Port ${preferredPort} in use, bound to http://127.0.0.1:${port} instead`)
        } else {
          apiLogger.info(`Server started on http://127.0.0.1:${port}`)
        }
        return
      } catch (err: any) {
        await candidate.close().catch((error) => apiLogger.error('Failed to release API listener', error))
        if (!requested) return
        lastErr = err
        if (err.code !== 'EADDRINUSE') break
        apiLogger.warn(`Port ${port} is already in use, trying ${port + 1}…`)
      }
    }

    startedAt = null
    runningPort = null
    if (lastErr?.code === 'EADDRINUSE') {
      lastError = `PORT_IN_USE:${preferredPort}`
      apiLogger.warn(`No available port found starting from ${preferredPort}`)
    } else {
      lastError = lastErr?.message || 'Unknown error'
      apiLogger.error('Failed to start', lastErr)
    }
    throw lastErr
  }

  function stop(): Promise<void> {
    requested = false
    if (stopping) return stopping
    stopping = (async () => {
      await starting?.catch(() => {})
      const active = server
      if (active) await active.close()
      server = null
      runningPort = null
      startedAt = null
      lastError = null
    })().finally(() => {
      stopping = undefined
    })
    return stopping
  }

  function close() {
    closed = true
    return stop()
  }

  /**
   * Auto-restore on app startup: attempt to start if config.enabled is true.
   * Failures are silently recorded (does not affect normal app usage).
   */
  async function autoStart(): Promise<void> {
    const config = configManager.load()
    if (!config.enabled) return

    try {
      await start()
    } catch {
      // silent failure, lastError already recorded
    }
  }

  /**
   * Set enabled state (persisted)
   */
  async function setEnabled(enabled: boolean): Promise<ApiServerStatus> {
    if (closed) return getStatus()
    const config = configManager.load()
    config.enabled = enabled
    configManager.save(config)

    if (enabled) {
      configManager.ensureToken(config)
      try {
        await start()
      } catch {
        // lastError already recorded
      }
    } else {
      await stop()
    }

    return getStatus()
  }

  /**
   * Set port (persisted, requires server restart)
   */
  async function setPort(port: number): Promise<ApiServerStatus> {
    const config = configManager.load()
    const wasRunning = requested && (!!server || !!starting)

    config.port = port
    configManager.save(config)

    if (wasRunning && !closed) {
      await stop()
      try {
        await start()
      } catch {
        // lastError already recorded
      }
    }

    return getStatus()
  }

  return { configManager, getStatus, autoStart, setEnabled, setPort, close }
}
export type ExternalApi = ReturnType<typeof createExternalApi>
