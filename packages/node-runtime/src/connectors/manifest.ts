import fs from 'node:fs'
import path from 'node:path'
import { isRuntimeVersionAtLeast } from '../data-dir-compat'

export class ConnectorError extends Error {
  constructor(
    readonly code: string,
    detail?: string
  ) {
    super(detail ? code + ': ' + detail : code)
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function isConnectorId(id: unknown): id is string {
  return (
    isText(id) &&
    /^[a-z0-9][a-z0-9._-]{2,63}$/.test(id) &&
    !id.startsWith('builtin.') &&
    !id.endsWith('.') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/.test(id)
  )
}

export function localized(value: unknown): value is Record<string, string> {
  return isRecord(value) && (isText(value['en-US']) || isText(value['zh-CN'])) && Object.values(value).every(isText)
}

const permissions = new Set(['filesystem.read', 'network.outbound', 'localAppAccess', 'browser.openUrl'])

// Anchor both executable and export paths to the directory resolved before starting the plugin.
export function containedFile(root: string, relative: unknown, code: 'INVALID_OUTPUT' | 'INVALID_MANIFEST'): string {
  try {
    if (
      !isText(relative) ||
      path.isAbsolute(relative) ||
      /[\\:\0]/.test(relative) ||
      relative.split('/').includes('..')
    )
      throw new ConnectorError(code)
    const file = fs.realpathSync(path.join(root, relative))
    if (!file.startsWith(root + path.sep)) throw new ConnectorError(code)
    const stat = fs.statSync(file)
    if (!stat.isFile() || (code === 'INVALID_OUTPUT' && stat.nlink !== 1)) throw new ConnectorError(code)
    return file
  } catch {
    throw new ConnectorError(code, 'Expected a regular file inside the assigned directory.')
  }
}

// Inspect a local package without starting it, resolving commands via PATH or executing build scripts.
export function inspectConnector(directory: string, appVersion: string) {
  const invalid = new ConnectorError('INVALID_MANIFEST')
  let root: string
  let data: unknown
  try {
    root = fs.realpathSync(directory)
    const manifest = containedFile(root, 'manifest.json', 'INVALID_MANIFEST')
    if (fs.statSync(manifest).size > 1024 * 1024) throw invalid
    data = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  } catch {
    throw invalid
  }
  if (
    !isRecord(data) ||
    data.apiVersion !== '1' ||
    data.transport !== 'stdio' ||
    !isConnectorId(data.id) ||
    !isText(data.version) ||
    !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(data.version) ||
    !localized(data.name) ||
    (data.description !== undefined && !localized(data.description)) ||
    (data.author !== undefined && !isText(data.author)) ||
    (data.icon !== undefined && !isText(data.icon)) ||
    !Array.isArray(data.os) ||
    !data.os.every(isText) ||
    !Array.isArray(data.platforms) ||
    !data.platforms.length ||
    !data.platforms.every(isText) ||
    !Array.isArray(data.permissions) ||
    !data.permissions.every((item) => permissions.has(item)) ||
    !isRecord(data.runtime)
  )
    throw invalid

  if (!data.os.includes(process.platform)) throw new ConnectorError('UNSUPPORTED_PLATFORM')
  let iconUrl: string | undefined
  if (data.icon !== undefined) {
    const icon = containedFile(root, data.icon, 'INVALID_MANIFEST')
    if (!/\.(png|svg|webp)$/i.test(icon) || fs.statSync(icon).size > 64 * 1024) throw invalid
    const ext = path.extname(icon).slice(1).toLowerCase()
    iconUrl = 'data:image/' + (ext === 'svg' ? 'svg+xml' : ext) + ';base64,' + fs.readFileSync(icon, 'base64')
  }
  if (
    data.minChatLabVersion !== undefined &&
    (!isText(data.minChatLabVersion) || !isRuntimeVersionAtLeast(appVersion, data.minChatLabVersion))
  ) {
    throw new ConnectorError('UNSUPPORTED_VERSION')
  }
  const { type, targets, args = [] } = data.runtime
  if (!Array.isArray(args) || !args.every(isText)) throw invalid
  const target = process.platform + '-' + process.arch
  if (type !== 'binary' && type !== 'node') throw invalid
  const entry = type === 'node' ? data.runtime.entry : isRecord(targets) ? targets[target] : undefined
  if (type === 'binary' && !entry) throw new ConnectorError('UNSUPPORTED_PLATFORM')
  const executable = containedFile(root, entry, 'INVALID_MANIFEST')
  if (type === 'node' && !/\.[cm]?js$/.test(executable)) throw invalid
  return {
    root,
    id: data.id,
    version: data.version,
    name: data.name,
    description: data.description,
    author: data.author,
    icon: data.icon,
    iconUrl,
    preflight: isRecord(data.capabilities) && data.capabilities.preflight === true,
    setup: isRecord(data.capabilities) && data.capabilities.setup === true,
    fields: isRecord(data.configSchema) ? data.configSchema.fields : undefined,
    platforms: data.platforms,
    permissions: data.permissions,
    os: data.os,
    type,
    command: type === 'node' ? process.execPath : executable,
    args: type === 'node' ? [executable, ...args] : args,
  }
}

export type ConnectorPackage = ReturnType<typeof inspectConnector>
