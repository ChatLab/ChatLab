import path from 'node:path'
import { appLogger } from '../logging/app-logger'
import { ConnectorError, isConnectorId } from './manifest'
import { ConnectorRegistry } from './registry'
import type { ConnectorOptions } from './stdio-client'
import type { ConnectorService } from './connector-service'

// Keep host paths and the installation lifecycle out of the shared pull engine.
export class ConnectorSyncProvider {
  private readonly registry: ConnectorRegistry
  constructor(
    private readonly systemDir: string,
    private readonly host: ConnectorOptions['host']
  ) {
    this.registry = new ConnectorRegistry(systemDir, host.appVersion)
  }

  isAvailable(id: string) {
    try {
      return this.registry.list().some((item) => item.id === id && item.enabled)
    } catch (error) {
      appLogger.warn('connector', 'Cannot read connector registry; skipping scheduled sync', error)
      return false
    }
  }

  exportSession(
    source: { id: string; connectorId: string; accountKey: string },
    request: Parameters<ConnectorService['exportSession']>[0],
    signal: AbortSignal,
    write: (file: string) => Promise<number>
  ) {
    const { id, connectorId, accountKey } = source
    if (!isConnectorId(connectorId) || !/^src_[a-f0-9]{12}$/.test(id)) throw new ConnectorError('CONFIG_INVALID')
    return this.registry.withConnector(
      connectorId,
      {
        host: this.host,
        signal,
        workDir: path.join(this.systemDir, 'plugins-data', connectorId, id),
        context: { sourceId: id, config: { accountKey }, secrets: {} },
      },
      (service) => service.exportSession(request, write)
    )
  }
}
