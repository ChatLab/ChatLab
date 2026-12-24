import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { withFileLock, writeJsonFileAtomically } from '@openchatlab/config'
import { appLogger } from '../logging/app-logger'
import { ConnectorError, isConnectorId, isRecord, isText } from './manifest'
import { ConnectorRegistry } from './registry'
import { advanceSetup, startSetup, type SetupState } from './setup'
import type { ConnectorOptions } from './stdio-client'
import type { ConnectorService } from './connector-service'

interface Source {
  id: string
  connectorId: string
  accountKey: string
}
interface Credentials extends Source {
  checksum: string
  context: SetupState['context']
}

interface Flow extends SetupState {
  connectorId: string
  checksum: string
  controller: AbortController
  timeout: NodeJS.Timeout
  pending?: Promise<unknown>
  sessions: Map<string, string>
  importing?: PromiseWithResolvers<void>
}

export class ConnectorSyncProvider {
  readonly registry: ConnectorRegistry
  private stopping = false
  private readonly flows = new Map<string, Flow>()
  private readonly credentialsFile: string
  constructor(
    private readonly systemDir: string,
    private readonly host: ConnectorOptions['host']
  ) {
    this.registry = new ConnectorRegistry(systemDir, host.appVersion)
    this.credentialsFile = path.join(systemDir, 'settings', 'connector-secrets.json')
  }

  isAvailable(id: string) {
    try {
      return this.registry.list().some((item) => item.id === id && item.enabled)
    } catch (error) {
      appLogger.warn('connector', 'Cannot read connector registry; skipping scheduled sync', error)
      return false
    }
  }

  private readCredentials(): Record<string, Credentials> {
    if (!fs.existsSync(this.credentialsFile)) return {}
    try {
      const data: unknown = JSON.parse(fs.readFileSync(this.credentialsFile, 'utf8'))
      if (isRecord(data)) return data as Record<string, Credentials>
    } catch {
      /* Do not include raw JSON fragments in logs. */
    }
    throw new ConnectorError('CONFIG_INVALID')
  }

  saveCredentials(id: string, value?: Credentials) {
    if (!value && !fs.existsSync(this.credentialsFile)) return
    fs.mkdirSync(path.dirname(this.credentialsFile), { recursive: true, mode: 0o700 })
    withFileLock(this.credentialsFile, () => {
      const data = this.readCredentials()
      if (value) data[id] = value
      else if (Object.hasOwn(data, id)) delete data[id]
      else return
      writeJsonFileAtomically(this.credentialsFile, data, 0o600)
    })
  }

  private workDir(connectorId: string, id: string) {
    if (!isConnectorId(connectorId) || !/^src_[a-f0-9]{12}$/.test(id)) throw new ConnectorError('CONFIG_INVALID')
    return path.join(this.systemDir, 'plugins-data', connectorId, id)
  }

  private options({ id, connectorId, accountKey }: Source) {
    const workDir = this.workDir(connectorId, id)
    const flow = this.flows.get(id)
    const account = flow?.importing ? flow : this.readCredentials()[id]
    if (
      account &&
      (account.connectorId !== connectorId ||
        account.accountKey !== accountKey ||
        !account.checksum ||
        !account.context)
    )
      throw new ConnectorError('AUTH_REQUIRED')
    return {
      host: this.host,
      workDir,
      checksum: account?.checksum,
      context: account?.context ?? { sourceId: id, config: { accountKey }, secrets: {} },
    }
  }

  private getFlow(connectorId: string, id: string) {
    const flow = this.flows.get(id)
    if (this.stopping || !flow || flow.connectorId !== connectorId || flow.controller.signal.aborted)
      throw new ConnectorError('SETUP_EXPIRED')
    if (flow.pending || flow.importing) throw new ConnectorError('CONNECTOR_BUSY')
    flow.timeout.refresh()
    return flow
  }

  private async invoke<T>(flow: Flow, fn: (service: ConnectorService) => Promise<T>) {
    const { connectorId, checksum, context, controller } = flow
    const pending = this.registry.withConnector(
      connectorId,
      {
        host: this.host,
        context,
        checksum,
        signal: controller.signal,
        workDir: this.workDir(connectorId, flow.step.flowId),
      },
      fn
    )
    flow.pending = pending
    try {
      return await pending
    } finally {
      flow.pending = undefined
    }
  }
  async start(connectorId: string) {
    if (this.stopping) throw new ConnectorError('CANCELLED')
    const installed = this.registry.list().find((item) => item.id === connectorId && item.enabled)
    if (!installed) throw new ConnectorError('NOT_INSTALLED')
    const flowId = 'src_' + randomBytes(6).toString('hex')
    const flow: Flow = {
      connectorId,
      checksum: installed.checksum,
      controller: new AbortController(),
      context: { sourceId: flowId, config: {}, secrets: {} },
      sessions: new Map(),
      step: { status: 'configure', flowId, fields: [] },
      timeout: setTimeout(() => void this.cancel(connectorId, flowId), 15 * 60 * 1000).unref(),
    }
    this.flows.set(flowId, flow)
    try {
      flow.step = await this.invoke(flow, (service) => startSetup(service, flowId))
      if (!flow.step.blocked && !flow.step.fields.length && !flow.step.checks?.length)
        return await this.advance(connectorId, flowId, {})
      return flow.step
    } catch (error) {
      await this.cancel(connectorId, flowId)
      throw error
    }
  }

  async advance(connectorId: string, id: string, input: unknown) {
    const flow = this.getFlow(connectorId, id)
    flow.step = await this.invoke(flow, (service) => advanceSetup(service, flow, input))
    return flow.step
  }

  async sessions(connectorId: string, source: string | Source, query: Parameters<ConnectorService['listSessions']>[0]) {
    if (typeof source !== 'string') {
      if (source.connectorId !== connectorId) throw new ConnectorError('CONFIG_INVALID')
      return this.registry.withConnector(connectorId, this.options(source), (service) => service.listSessions(query))
    }
    const flow = this.getFlow(connectorId, source)
    if (!flow.accountKey) throw new ConnectorError('AUTH_REQUIRED')
    const page = await this.invoke(flow, (service) => service.listSessions(query))
    for (const item of page.sessions) flow.sessions.set(item.id, item.name)
    return page
  }
  // Only commit a subscription after the user has explicitly selected discovered sessions.
  connect<T>(
    connectorId: string,
    id: string,
    ids: unknown,
    once: boolean,
    create: (accountKey: string, sessions: Array<{ name: string; remoteSessionId: string }>) => T
  ) {
    const flow = this.getFlow(connectorId, id)
    if (!flow.accountKey || !Array.isArray(ids) || !ids.length || ids.length !== new Set(ids).size)
      throw new ConnectorError('CONFIG_INVALID')
    if (
      !this.registry.list().some((item) => item.enabled && item.id === connectorId && item.checksum === flow.checksum)
    )
      throw new ConnectorError('PACKAGE_CHANGED')
    const sessions = ids.map((remoteSessionId) => {
      const name = flow.sessions.get(remoteSessionId)
      if (!isText(remoteSessionId) || !name) throw new ConnectorError('CONFIG_INVALID')
      return { name, remoteSessionId }
    })
    if (!once)
      this.saveCredentials(id, {
        id,
        connectorId,
        checksum: flow.checksum,
        accountKey: flow.accountKey,
        context: flow.context,
      })
    try {
      const result = create(flow.accountKey, sessions)
      if (once) flow.importing = Promise.withResolvers<void>()
      else {
        clearTimeout(flow.timeout)
        this.flows.delete(id)
      }
      return result
    } catch (error) {
      if (!once) this.saveCredentials(id)
      throw error
    }
  }

  // On a retryable write failure keep the wizard alive, never its in-memory subscription.
  async finishOnce(connectorId: string, id: string, success: boolean) {
    const flow = this.flows.get(id)
    if (!flow || flow.connectorId !== connectorId) return
    const importing = flow.importing
    flow.importing = undefined
    try {
      if (success || this.stopping) await this.cancel(connectorId, id)
      else flow.timeout.refresh()
    } finally {
      importing?.resolve()
    }
  }

  async cancel(connectorId: string, id: string) {
    const flow = this.flows.get(id)
    if (!flow || flow.connectorId !== connectorId || flow.importing) return
    this.flows.delete(id)
    clearTimeout(flow.timeout)
    flow.controller.abort()
    if (flow.pending) await Promise.allSettled([flow.pending])
    try {
      fs.rmSync(this.workDir(connectorId, id), { recursive: true, force: true })
    } catch (error) {
      appLogger.warn('connector', 'Failed to remove incomplete setup data', error)
    }
  }

  async stopSetup(connectorId?: string) {
    // A scoped uninstall leaves other connectors and future setup available.
    if (!connectorId) this.stopping = true
    const active = [...this.flows.entries()].filter(
      ([, flow]) => !connectorId || (!flow.importing && flow.connectorId === connectorId)
    )
    await Promise.all(active.map(([id, flow]) => flow.importing?.promise ?? this.cancel(flow.connectorId, id)))
  }

  exportSession(
    source: Source,
    request: Parameters<ConnectorService['exportSession']>[0],
    signal: AbortSignal,
    write: (file: string) => Promise<number>
  ) {
    return this.registry.withConnector(source.connectorId, { ...this.options(source), signal }, (service) =>
      service.exportSession(request, write)
    )
  }
}
