import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { withFileLock, writeJsonFileAtomically } from '@openchatlab/config'
import { appLogger } from '../logging/app-logger'
import { createChatLabTempDir, removeChatLabTempDir } from '../temp-workspace'
import { ConnectorError, isConnectorId, isRecord, isText } from './manifest'
import { ConnectorService } from './connector-service'
import { packageChecksum, stagePackage } from './package'
import type { ConnectorOptions } from './stdio-client'

type InstalledConnector = Awaited<ReturnType<typeof stagePackage>>['info'] & { enabled: boolean }

function ensureDirectory(dir: string) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) throw new ConnectorError('INVALID_REGISTRY')
}

// Called under the registry lock. An interrupted uninstall leaves the installation usable.
function prepareRuns(runs: string, stop: string) {
  ensureDirectory(runs)
  const marker = fs.lstatSync(stop, { throwIfNoEntry: false })
  if (!marker) return
  if (!marker.isFile()) throw new ConnectorError('INVALID_REGISTRY')
  if (ownerAlive(fs.readFileSync(stop, 'utf8'))) throw new ConnectorError('UNINSTALL_IN_PROGRESS')
  fs.unlinkSync(stop)
}

export class ConnectorRegistry {
  private readonly root: string
  private readonly index: string
  private readonly packages: string

  constructor(
    systemDir: string,
    private readonly appVersion: string
  ) {
    this.root = path.join(systemDir, 'plugins')
    this.index = path.join(this.root, 'registry.json')
    this.packages = path.join(this.root, 'connectors')
  }

  list(): InstalledConnector[] {
    if (!fs.existsSync(this.index)) return []
    try {
      const entries: unknown = JSON.parse(fs.readFileSync(this.index, 'utf8'))
      if (
        Array.isArray(entries) &&
        entries.every(
          (item) =>
            isRecord(item) &&
            isConnectorId(item.id) &&
            isText(item.version) &&
            isText(item.checksum) &&
            typeof item.enabled === 'boolean'
        ) &&
        new Set(entries.map((item) => item.id)).size === entries.length
      )
        return entries
    } catch {
      // Never overwrite an unreadable index with an empty list.
    }
    throw new ConnectorError('INVALID_REGISTRY')
  }

  async preview(source: string) {
    const stage = createChatLabTempDir('connectors', 'preview-')
    try {
      const { info } = await stagePackage(source, stage, this.appVersion)
      return {
        ...info,
        risk: 'Not sandboxed. This connector can run with your OS permissions. Only install trusted code.',
      }
    } finally {
      removeChatLabTempDir(stage, 'connectors')
    }
  }

  async install(source: string, confirmedChecksum: string) {
    if (!isText(confirmedChecksum)) throw new ConnectorError('CONFIRMATION_REQUIRED')
    ensureDirectory(this.root)
    ensureDirectory(this.packages)
    // Stage on the destination volume so publication is one rename, even with a separate temp device.
    const stage = fs.mkdtempSync(path.join(this.root, '.install-'))
    try {
      const { root, info } = await stagePackage(source, stage, this.appVersion)
      if (info.checksum !== confirmedChecksum) throw new ConnectorError('PACKAGE_CHANGED', 'Preview the package again.')
      const entry = { ...info, enabled: true }
      const destination = path.join(this.packages, info.id)
      withFileLock(this.index, () => {
        const list = this.list()
        if (list.some((item) => item.id === info.id) || fs.lstatSync(destination, { throwIfNoEntry: false }))
          throw new ConnectorError('ALREADY_INSTALLED')
        fs.renameSync(root, destination)
        try {
          writeJsonFileAtomically(this.index, [...list, entry], 0o600)
        } catch (error) {
          fs.renameSync(destination, root)
          throw error
        }
      })
      appLogger.info('connector:' + info.id, 'Local connector installed', { version: info.version })
      return entry
    } finally {
      fs.rmSync(stage, { recursive: true, force: true })
    }
  }

  private paths(id: string) {
    if (!isConnectorId(id)) throw new ConnectorError('NOT_INSTALLED')
    ensureDirectory(this.root)
    ensureDirectory(this.packages)
    const runs = path.join(this.root, '.runs-' + id)
    return { directory: path.join(this.packages, id), runs, stop: path.join(runs, 'stop') }
  }

  // A CLI and a desktop host can share the same installation. Only a worker's own host stops it.
  async withConnector<T>(
    id: string,
    options: Omit<ConnectorOptions, 'directory'> & { checksum?: string },
    run: (service: ConnectorService) => Promise<T>
  ) {
    const { directory, runs, stop } = this.paths(id)
    const lease = path.join(runs, process.pid + '-' + randomUUID())
    const entry = withFileLock(this.index, () => {
      const item = this.list().find((item) => item.id === id)
      if (!item?.enabled) throw new ConnectorError('NOT_INSTALLED')
      if (options.checksum && options.checksum !== item.checksum) throw new ConnectorError('PACKAGE_CHANGED')
      if (!fs.lstatSync(directory, { throwIfNoEntry: false })?.isDirectory())
        throw new ConnectorError('PACKAGE_CHANGED')
      prepareRuns(runs, stop)
      fs.writeFileSync(lease, '', { flag: 'wx', mode: 0o600 })
      return item
    })

    const controller = new AbortController()
    const timer = setInterval(() => {
      if (fs.existsSync(stop)) controller.abort()
    }, 150)
    timer.unref()
    try {
      if ((await packageChecksum(directory)) !== entry.checksum) throw new ConnectorError('PACKAGE_CHANGED')
      if (fs.existsSync(stop)) throw new ConnectorError('CANCELLED')
      const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
      const service = new ConnectorService({ ...options, directory, signal })
      if (service.pkg.id !== id || service.pkg.version !== entry.version) throw new ConnectorError('PACKAGE_CHANGED')
      return await run(service)
    } finally {
      clearInterval(timer)
      fs.rmSync(lease, { force: true })
    }
  }

  async uninstall(id: string) {
    const { directory, runs, stop } = this.paths(id)
    // Register the stop request under the same lock used to start work. Never hold it across an await.
    withFileLock(this.index, () => {
      if (!this.list().some((item) => item.id === id)) throw new ConnectorError('NOT_INSTALLED')
      prepareRuns(runs, stop)
      fs.writeFileSync(stop, String(process.pid), { flag: 'wx', mode: 0o600 })
    })
    try {
      const deadline = Date.now() + 12000
      while (fs.readdirSync(runs).some((name) => name !== 'stop' && ownerAlive(name.split('-')[0]))) {
        if (Date.now() >= deadline)
          throw new ConnectorError('CONNECTOR_BUSY', 'Wait for running tasks to finish and retry.')
        await delay(75)
      }
      const removed = path.join(this.root, '.uninstall-' + randomUUID())
      withFileLock(this.index, () => {
        const list = this.list()
        const existing = fs.lstatSync(directory, { throwIfNoEntry: false })
        if (existing && !existing.isDirectory()) throw new ConnectorError('INVALID_REGISTRY')
        if (existing) fs.renameSync(directory, removed)
        try {
          writeJsonFileAtomically(
            this.index,
            list.filter((item) => item.id !== id),
            0o600
          )
        } catch (error) {
          if (existing) fs.renameSync(removed, directory)
          throw error
        }
        fs.rmSync(runs, { recursive: true, force: true })
      })
      fs.rmSync(removed, { recursive: true, force: true, maxRetries: 3 })
      appLogger.info('connector:' + id, 'Local connector uninstalled')
      return { id }
    } catch (error) {
      fs.rmSync(stop, { force: true })
      throw error
    }
  }
}

// Only probe liveness. Never send a termination signal to a PID from disk.
function ownerAlive(owner: string) {
  const pid = Number(owner)
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}
