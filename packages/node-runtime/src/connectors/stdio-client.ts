import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ConnectorError, type ConnectorPackage, isRecord, isText } from './manifest'
import { appLogger } from '../logging/app-logger'

export interface ConnectorProgress {
  requestId: number
  stage: string
  current?: number
  total?: number
  percentage?: number
}

export interface ConnectorOptions {
  directory: string
  workDir: string
  host: { appVersion: string; platform: 'desktop' | 'cli' | 'cli-web'; locale: string }
  context?: { sourceId?: string; config: Record<string, unknown>; secrets: Record<string, string> }
  signal?: AbortSignal
  onProgress?: (progress: ConnectorProgress) => void
  exportTimeoutMs?: number
  stopTimeoutMs?: number
}

const MAX_FRAME_BYTES = 4 * 1024 * 1024
const RPC_ERRORS = new Map([
  [-32800, 'CANCELLED'],
  [-32801, 'AUTH_REQUIRED'],
  [-32802, 'PERMISSION_DENIED'],
  [-32803, 'APP_NOT_RUNNING'],
  [-32804, 'CONFIG_INVALID'],
  [-32805, 'SESSION_NOT_FOUND'],
  [-32806, 'RATE_LIMITED'],
  [-32807, 'CURSOR_INVALID'],
  [-32808, 'STORAGE_LOCKED'],
  [-32809, 'UNSUPPORTED_PLATFORM'],
  [-32810, 'EXPORT_FAILED'],
])

// Limit bytes before decoding: readline would buffer an unterminated frame indefinitely.
async function* frames(stdout: NodeJS.ReadableStream) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const parts: Buffer[] = []
  let size = 0
  for await (const chunk of stdout as AsyncIterable<Buffer>) {
    let start = 0
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start)
      const part = chunk.subarray(start, end < 0 ? chunk.length : end)
      size += part.length
      if (size > MAX_FRAME_BYTES) throw new ConnectorError('PROTOCOL_ERROR', 'Frame exceeds 4 MiB.')
      parts.push(part)
      if (end < 0) break
      let frame: unknown
      try {
        frame = JSON.parse(decoder.decode(Buffer.concat(parts, size)))
      } catch {
        throw new ConnectorError('PROTOCOL_ERROR', 'Invalid NDJSON.')
      }
      parts.length = 0
      size = 0
      start = end + 1
      if (!isRecord(frame) || frame.jsonrpc !== '2.0') throw new ConnectorError('PROTOCOL_ERROR')
      yield frame
    }
  }
  if (size) throw new ConnectorError('PROTOCOL_ERROR', 'Incomplete frame.')
}

function childEnv(pkg: ConnectorPackage): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const name of [
    'PATH',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'LANG',
    'LC_ALL',
    'TZ',
    'TMPDIR',
    'TEMP',
    'SYSTEMROOT',
    'COMSPEC',
  ]) {
    if (process.env[name] !== undefined) env[name] = process.env[name]
  }
  if (pkg.type === 'node' && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

// Check for growing files only when the progress watchdog would otherwise expire.
function outputBytes(dir: string): number {
  if (fs.lstatSync(dir).isSymbolicLink()) throw new ConnectorError('INVALID_OUTPUT')
  let bytes = 0
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const location = path.join(dir, item.name)
    if (item.isFile()) bytes += fs.statSync(location).size
    else if (item.isDirectory()) bytes += outputBytes(location)
  }
  return bytes
}

// One serial conversation per operation. Stop the producer before inspecting or importing its files.
export async function callConnector(
  pkg: ConnectorPackage,
  opts: ConnectorOptions,
  method: 'sessions.list' | 'session.export' | 'preflight' | 'setup.step',
  params: Record<string, unknown>
) {
  const { signal, stopTimeoutMs = 5000 } = opts
  if (signal?.aborted) throw new ConnectorError('CANCELLED')
  const stateDir = path.join(opts.workDir, 'state')
  const cacheDir = path.join(opts.workDir, 'cache')
  for (const dir of [stateDir, cacheDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const windows = process.platform === 'win32'
  const child = spawn(pkg.command, pkg.args, {
    cwd: pkg.root,
    env: childEnv(pkg),
    windowsHide: true,
    detached: !windows,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const scope = 'connector:' + pkg.id
  appLogger.info(scope, 'Starting connector', { method })
  // Untrusted diagnostics may contain chat text or secrets. Count bytes but never relay raw stderr.
  let stderrBytes = 0
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBytes += chunk.length
  })
  let closed = false
  const done = new Promise<number | null>((resolve) =>
    child.once('close', (code) => {
      closed = true
      resolve(code)
    })
  )
  const input = frames(child.stdout)
  let timer: NodeJS.Timeout | undefined
  let stopped: ConnectorError | undefined
  let id = 0

  function kill(force: boolean) {
    if (!child.pid || closed) return
    if (windows) {
      const result = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      if (result.status !== 0) child.kill('SIGKILL')
    } else {
      try {
        process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM')
      } catch {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }
    }
  }
  function fail(code: string) {
    stopped ??= new ConnectorError(code)
    kill(true)
  }
  child.on('error', () => fail('PROCESS_CRASHED'))
  // The leader may exit while its helpers still hold pipes or an output file.
  if (!windows) child.once('exit', () => kill(true))
  child.stdin.on('error', () => fail('PROCESS_CRASHED'))

  function send(frame: object) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
  }

  function cancel(code: string) {
    if (stopped || closed) return
    stopped = new ConnectorError(code)
    clearTimeout(timer)
    send({ method: 'notifications/cancel', params: { requestId: id } })
    timer = setTimeout(() => kill(true), stopTimeoutMs)
  }
  const abort = () => cancel('CANCELLED')
  signal?.addEventListener('abort', abort, { once: true })

  async function request(name: string, body: object) {
    const timeout =
      name === 'initialize'
        ? 15000
        : name === 'shutdown'
          ? stopTimeoutMs
          : name === 'session.export'
            ? (opts.exportTimeoutMs ?? 120000)
            : 60000
    let bytes = 0
    function watch() {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (name === 'shutdown') return fail('PROCESS_TIMEOUT')
        if (name === 'session.export' && typeof params.outputDir === 'string') {
          try {
            const current = outputBytes(params.outputDir)
            if (current > bytes) {
              bytes = current
              watch()
              return
            }
          } catch {
            return fail('INVALID_OUTPUT')
          }
        }
        cancel('PROCESS_TIMEOUT')
      }, timeout)
    }
    send({ id: ++id, method: name, params: body })
    watch()
    while (true) {
      const { value: frame, done: end } = await input.next()
      if (end) throw new ConnectorError('PROCESS_CRASHED')
      if (frame.method === 'notifications/progress' && frame.id === undefined && name === method) {
        const event = frame.params
        if (!isRecord(event) || event.requestId !== id || !isText(event.stage))
          throw new ConnectorError('PROTOCOL_ERROR')
        if (!stopped) {
          watch()
          opts.onProgress?.({
            requestId: id,
            stage: event.stage,
            current: typeof event.current === 'number' ? event.current : undefined,
            total: typeof event.total === 'number' ? event.total : undefined,
            percentage: typeof event.percentage === 'number' ? event.percentage : undefined,
          })
        }
        continue
      }
      if (stopped) throw stopped
      if (frame.id !== id || 'method' in frame || Object.hasOwn(frame, 'result') === Object.hasOwn(frame, 'error'))
        throw new ConnectorError('PROTOCOL_ERROR')
      if (isRecord(frame.error) && typeof frame.error.code === 'number') {
        const error = RPC_ERRORS.get(frame.error.code)
        throw new ConnectorError(error ?? 'PROTOCOL_ERROR')
      }
      if (!isRecord(frame.result)) throw new ConnectorError('PROTOCOL_ERROR')
      return frame.result
    }
  }

  try {
    const init = await request('initialize', {
      protocolVersion: '1',
      host: { app: 'chatlab', ...opts.host, os: process.platform, arch: process.arch },
      paths: { stateDir, cacheDir },
    })
    if (
      init.protocolVersion !== '1' ||
      !isRecord(init.plugin) ||
      init.plugin.id !== pkg.id ||
      init.plugin.version !== pkg.version ||
      !isRecord(init.capabilities) ||
      !Array.isArray(init.chatlabFormatVersions) ||
      !init.chatlabFormatVersions.includes('0.0.2')
    ) {
      throw new ConnectorError('PROTOCOL_ERROR', 'Incompatible handshake.')
    }
    const result = await request(method, { ...params, context: opts.context ?? { config: {}, secrets: {} } })
    signal?.removeEventListener('abort', abort)
    const shutdown = await request('shutdown', { reason: 'host_exit' })
    if (shutdown.ok !== true) throw new ConnectorError('PROTOCOL_ERROR')
    child.stdin.end()
    if (!(await input.next()).done) throw new ConnectorError('PROTOCOL_ERROR')
    if ((await done) !== 0) throw new ConnectorError('PROCESS_CRASHED')
    if (stopped) throw stopped
    if (signal?.aborted) throw new ConnectorError('CANCELLED')
    appLogger.info(scope, 'Connector stopped', { method, stderrBytes })
    return result
  } catch (error) {
    const failure = stopped ?? (error instanceof ConnectorError ? error : new ConnectorError('PROCESS_CRASHED'))
    appLogger.warn(scope, 'Connector request stopped', { method, code: failure.code, stderrBytes })
    throw failure
  } finally {
    signal?.removeEventListener('abort', abort)
    clearTimeout(timer)
    if (!closed) {
      kill(false)
      const force = setTimeout(() => kill(true), stopTimeoutMs)
      await done
      clearTimeout(force)
    }
  }
}
