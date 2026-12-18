import type { Command } from 'commander'
import path from 'node:path'
import { getConfigDir } from '@openchatlab/config'
import { getSessionInfo, type PathProvider } from '@openchatlab/core'
import {
  ConnectorService,
  ConnectorRegistry,
  type ConnectorOptions,
  ConnectorError,
  DatabaseManager,
  createChatLabTempDir,
  removeChatLabTempDir,
  appLogger,
  inspectConnector,
} from '@openchatlab/node-runtime'
import { DirectImporter } from '../sync/adapters'
import { resolveNativeBinding } from '../runtime'
import { withJsonDiagnosticsOnStderr } from '../import/command'
import { getVersion } from '../version'

interface Options {
  allowRun?: boolean
  discover?: boolean
  keyword?: string
  cursor?: string
  export?: string
  json?: boolean
}

// All paths, including cache eviction on failed imports, belong to this disposable run.
function checkDatabase(root: string) {
  const provider: PathProvider = {
    getSystemDir: () => root,
    getUserDataDir: () => root,
    getDatabaseDir: () => path.join(root, 'databases'),
    getCacheDir: () => path.join(root, 'cache'),
    getVectorDir: () => path.join(root, 'vector'),
    getAiDataDir: () => path.join(root, 'ai'),
    getSettingsDir: () => path.join(root, 'settings'),
    getTempDir: () => root,
    getLogsDir: () => root,
    getDownloadsDir: () => root,
  }
  return new DatabaseManager(provider, {
    nativeBinding: resolveNativeBinding(),
    runtime: { kind: 'cli', version: getVersion() },
  })
}

async function checkImport(service: ConnectorService, remoteSessionId: string, repeat: boolean) {
  const root = createChatLabTempDir('connectors', 'sqlite-')
  let manager: DatabaseManager | undefined
  try {
    manager = checkDatabase(root)
    const importer = new DirectImporter(manager)
    // This database is unique to this invocation and never shared with a real subscription.
    const sessionId = 'connector_check'
    let target: string | undefined
    const write = async (file: string) => {
      const result = await importer.importFile(file, target, sessionId, { preserveFallbackMultiplicity: true })
      if (!result.success) throw new ConnectorError(result.retryable ? 'IMPORT_IN_PROGRESS' : 'IMPORT_FAILED')
      target = sessionId
      return result.newMessageCount
    }
    const first = await service.exportSession({ remoteSessionId, mode: 'full' }, write)
    const newMessages = [first.newMessageCount]
    if (repeat) {
      const next = await service.exportSession(
        { remoteSessionId, mode: 'incremental', cursor: first.nextCursor },
        write
      )
      newMessages.push(next.newMessageCount)
    }
    if (!target) return { newMessages, totalMessages: 0, members: 0, hasOwner: false }
    const db = manager.open(sessionId)
    const info = db && getSessionInfo(db)
    if (!info || info.messageCount !== newMessages.reduce((a, b) => a + b, 0))
      throw new ConnectorError('VERIFICATION_FAILED', 'Could not confirm imported message count.')
    return { newMessages, totalMessages: info.messageCount, members: info.memberCount, hasOwner: !!info.ownerId }
  } finally {
    manager?.closeAll()
    removeChatLabTempDir(root, 'connectors')
  }
}

async function run(target: string, opts: Options, verify: boolean, installed?: ConnectorRegistry) {
  if (!opts.allowRun) {
    if (installed || verify || opts.export || opts.discover)
      throw new ConnectorError(
        'CONFIRMATION_REQUIRED',
        'Pass --allow-run only for trusted code. Connectors run with your OS permissions.'
      )
    const { id, version, name, platforms, permissions, os } = inspectConnector(target, getVersion())
    return { executed: false, id, version, name, platforms, permissions, os }
  }
  if (!opts.export && !opts.discover)
    throw new ConnectorError('INVALID_ARGUMENT', 'Specify --discover or --export <id>.')
  const workDir = createChatLabTempDir('connectors', 'dev-')
  const controller = new AbortController()
  const abort = () => controller.abort()
  process.on('SIGINT', abort)
  process.on('SIGTERM', abort)
  try {
    const options: Omit<ConnectorOptions, 'directory'> = {
      workDir,
      host: { platform: 'cli', appVersion: getVersion(), locale: 'en-US' },
      signal: controller.signal,
      onProgress: opts.json
        ? undefined
        : ({ current, total }) =>
            console.error('Exporting' + (current === undefined ? '' : ': ' + current + '/' + (total ?? '?'))),
    }
    const discover = (service: ConnectorService) => service.listSessions({ keyword: opts.keyword, cursor: opts.cursor })
    if (installed) return await installed.withConnector(target, options, discover)
    const service = new ConnectorService({ ...options, directory: target })
    if (!opts.export) return await discover(service)
    if (verify) {
      let cursor: string | undefined
      const seen = new Set<string>()
      while (true) {
        const { sessions, page } = await service.listSessions({ cursor })
        if (sessions.some((session) => session.id === opts.export)) break
        if (!page?.hasMore || !page.nextCursor) throw new ConnectorError('SESSION_NOT_FOUND')
        if (seen.has(page.nextCursor)) throw new ConnectorError('PROTOCOL_ERROR', 'Repeated session cursor.')
        cursor = page.nextCursor
        seen.add(cursor)
      }
    }
    return await checkImport(service, opts.export, verify)
  } finally {
    process.off('SIGINT', abort)
    process.off('SIGTERM', abort)
    removeChatLabTempDir(workDir, 'connectors')
  }
}

export function registerConnectorCommand(program: Command): void {
  const connector = program
    .command('connector')
    .description('Manage and test local connectors (unsandboxed; trusted code only)')
  const registry = new ConnectorRegistry(getConfigDir(), getVersion())
  const jsonHelp = 'Output one machine-readable JSON envelope'
  connector
    .command('list')
    .description('List installed connectors')
    .option('--json', jsonHelp)
    .action((opts: Options) => report('list', opts, true, async () => registry.list()))
  connector
    .command('install <path>')
    .description('Preview a local .clb-plugin, .zip or directory. Confirm separately to install.')
    .option('--confirm <checksum>', 'Install the exact contents approved in the preview')
    .option('--json', jsonHelp)
    .action((source: string, opts: Options & { confirm?: string }) =>
      report('install', opts, opts.confirm === undefined, () => {
        return opts.confirm === undefined ? registry.preview(source) : registry.install(source, opts.confirm)
      })
    )
  connector
    .command('uninstall <id>')
    .description('Stop and remove a connector, keeping imported chats')
    .option('--json', jsonHelp)
    .action((id: string, opts: Options) => report('uninstall', opts, false, () => registry.uninstall(id)))
  connector
    .command('discover <id>')
    .description('List sessions from an installed connector')
    .option('--allow-run', 'Allow execution with your OS permissions; not sandboxed')
    .option('--keyword <keyword>', 'Filter discovered sessions')
    .option('--cursor <cursor>', 'Continue a page of discovered sessions')
    .option('--json', jsonHelp)
    .action((id: string, opts: Options) =>
      report('discover', opts, true, () => run(id, { ...opts, discover: true }, false, registry))
    )
  for (const name of ['dev', 'verify']) {
    const verify = name === 'verify'
    const command = connector
      .command(name + ' <directory>')
      .description(
        verify
          ? 'Check session discovery and two pulls in temporary SQLite'
          : 'Preview a local manifest or test a trusted connector in temporary SQLite'
      )
      .option('--allow-run', 'Allow execution with your OS permissions; not sandboxed')
      .option('--json', jsonHelp)
    if (verify) command.requiredOption('--export <id>', 'Remote session to verify')
    else
      command
        .option('--discover', 'List remote sessions')
        .option('--keyword <keyword>', 'Filter discovered sessions')
        .option('--cursor <cursor>', 'Continue a page of discovered sessions')
        .option('--export <id>', 'Import only into temporary SQLite')
        .option('--dry-run', 'Temporary only (always enabled)')
    command.action((directory: string, opts: Options) => report(name, opts, true, () => run(directory, opts, verify)))
  }
}

async function report(name: string, opts: Options, dryRun: boolean, action: () => Promise<unknown>) {
  const base = { command: 'connector ' + name, meta: { apiVersion: 1, dryRun } }
  try {
    const data = await withJsonDiagnosticsOnStderr(!!opts.json, action)
    if (opts.json) console.log(JSON.stringify({ ...base, ok: true, data }))
    else {
      console.log(JSON.stringify(data, null, 2))
      if (name === 'install' && dryRun)
        console.log(
          'Not installed. To approve these files, repeat the command with --confirm <checksum> using the value above.'
        )
      if (name === 'dev' && !opts.allowRun)
        console.log('Not executed. Only use --allow-run for trusted code; connectors are not sandboxed.')
    }
  } catch (error) {
    const failure = error instanceof ConnectorError ? error : new ConnectorError('CONNECTOR_FAILED')
    appLogger.error('connector', 'Connector ' + name + ' failed', failure)
    if (opts.json)
      console.log(JSON.stringify({ ...base, ok: false, error: { code: failure.code, message: failure.message } }))
    else console.error(failure.message)
    process.exitCode = 1
  }
}
