/**
 * Worker 管理器
 * 负责创建、管理 Worker 线程，并处理与主进程的通信
 */

import { Worker } from 'worker_threads'
import { app } from 'electron'
import * as path from 'path'
import type { Command, Inputs, Progress, Result, WorkerMessage } from './commands'
import { appLogger } from '@openchatlab/node-runtime'
import { getDesktopAppVersion } from '../runtime/compat'
import { getPathProvider } from '../paths/provider'
import { getDatabaseDir, getCacheDir, getTempDir, getLogsDir, ensureDir } from '../paths/locations'
import { resolveDesktopNativeBinding } from '../runtime/native-sqlite'
import {
  getWorkerRequestTimeoutMs,
  isImportWriteRequest,
  mayMigrateMemberColumns,
  isRestartableReadOnlyRequestType,
} from './workerTimeoutPolicy'

const deletingSessions = new Set<string>()
let unconfirmedImport = false
const unconfirmedMessage = 'Worker exited during import. Restart ChatLab and check the session before retrying.'

// Worker 实例
let worker: Worker | null = null
let stopping: Promise<void> | undefined
const terminating = new Set<Promise<number>>()
const activeWork = new Set<Promise<unknown>>()

export function trackWork<T>(task: Promise<T>): Promise<T> {
  activeWork.add(task)
  const release = () => activeWork.delete(task)
  void task.then(release, release)
  return task
}

function terminateThread(thread: Worker): Promise<number> {
  const exit = thread.terminate()
  terminating.add(exit)
  const release = () => terminating.delete(exit)
  void exit.then(release, release)
  return exit
}

// 等待中的请求 Map
const pendingRequests = new Map<
  string,
  {
    resolve: (value: any) => void
    reject: (error: Error) => void
    timeout?: ReturnType<typeof setTimeout>
    finish?: () => void
    type: string
    sessionIds: string[]
    restartOnTimeout: boolean
    onProgress?: (progress: never) => void
  }
>()

// 请求 ID 计数器
let requestIdCounter = 0

export function hasActiveWrites() {
  return [...pendingRequests.values()].some(
    ({ type }) => isImportWriteRequest(type) || type === 'exportFilterResultToFile'
  )
}

function hasProgressRequest(): boolean {
  for (const pending of pendingRequests.values()) {
    if (pending.onProgress) return true
  }
  return false
}

function rejectAllPending(error: Error): void {
  for (const [id, pending] of pendingRequests.entries()) {
    if (pending.timeout) clearTimeout(pending.timeout)
    pending.finish?.()
    pending.reject(error)
    pendingRequests.delete(id)
  }
}

function hasNonRestartableRequest(): boolean {
  for (const pending of pendingRequests.values()) {
    if (!pending.restartOnTimeout) return true
  }
  return false
}

function terminateWorkerAfterQueryTimeout(type: string, timedOutWorker: Worker): void {
  if (stopping || !worker || worker !== timedOutWorker) return

  if (hasProgressRequest()) {
    console.warn(`[WorkerManager] Query timed out while a progress task is active; keeping worker alive: ${type}`)
    return
  }

  if (hasNonRestartableRequest()) {
    console.warn(`[WorkerManager] Query timed out while non-restartable work is active; keeping worker alive: ${type}`)
    return
  }

  console.warn(`[WorkerManager] Restarting worker after request timeout: ${type}`)
  worker = null
  rejectAllPending(new Error(`Worker restarted after request timeout: ${type}`))
  terminateThread(timedOutWorker).catch((error) => {
    console.error('[WorkerManager] Failed to terminate timed-out worker:', error)
  })
}

/**
 * 获取数据库目录
 */
export function getDbDirectory(): string {
  const dir = getDatabaseDir()
  ensureDir(dir)
  return dir
}

function getWorkerPath() {
  return path.join(__dirname, 'worker', 'dbWorker.js')
}
/**
 * 初始化 Worker
 */
export function initWorker(): void {
  if (stopping) throw new Error('Database worker is stopping')
  if (worker) {
    console.log('[WorkerManager] Worker already initialized')
    return
  }

  const workerPath = getWorkerPath()
  console.log('[WorkerManager] Initializing worker at:', workerPath)

  try {
    const initializedWorker = new Worker(workerPath, {
      workerData: {
        dbDir: getDbDirectory(),
        cacheDir: getCacheDir(),
        tempDir: getTempDir(),
        logsDir: getLogsDir(),
        nlpDir: path.join(getPathProvider().getSystemDir(), 'nlp'),
        appVersion: getDesktopAppVersion(app.getVersion()),
        // Worker threads cannot resolve the Electron-ABI binding themselves; hand it over.
        nativeBinding: resolveDesktopNativeBinding(),
      },
    })
    worker = initializedWorker

    // 监听 Worker 消息
    initializedWorker.on('message', (message) => {
      const { id, type, success, result, error, payload } = message

      const pending = pendingRequests.get(id)
      if (!pending || worker !== initializedWorker) return

      // 处理进度消息（不删除 pending，因为还没完成）
      if (type === 'progress') {
        if (pending.onProgress) {
          try {
            pending.onProgress(payload as never)
          } catch (error) {
            pending.onProgress = undefined
            appLogger.warn('worker', 'Import progress listener unavailable', error)
          }
        }
        return
      }

      // 处理完成或错误消息
      pendingRequests.delete(id)
      if (pending.timeout) clearTimeout(pending.timeout)
      pending.finish?.()

      if (success) {
        pending.resolve(result)
      } else {
        pending.reject(new Error(error))
      }
    })

    // 监听 Worker 错误
    initializedWorker.on('error', (error) => {
      console.error('[WorkerManager] Worker error:', error)
    })

    // 监听 Worker 退出
    initializedWorker.on('exit', (code) => {
      console.log('[WorkerManager] Worker exited with code:', code)
      if (worker !== initializedWorker) {
        console.log('[WorkerManager] Ignoring exit from replaced worker')
        return
      }
      worker = null

      // An exit without a reply cannot distinguish a rolled-back write from a committed one.
      if ([...pendingRequests.values()].some((p) => isImportWriteRequest(p.type))) {
        unconfirmedImport = true
        appLogger.error('worker', unconfirmedMessage)
      }
      rejectAllPending(new Error(unconfirmedImport ? unconfirmedMessage : 'Worker exited unexpectedly'))
    })

    console.log('[WorkerManager] Worker initialized successfully')
  } catch (error) {
    console.error('[WorkerManager] Failed to initialize worker:', error)
    throw error
  }
}

/**
 * 发送消息到 Worker 并等待响应
 */
export function sendToWorker<K extends Command>(
  type: K,
  payload: Inputs[K],
  options: { timeoutMs?: number; onProgress?: (progress: Progress<K>) => void } = {}
): Promise<Result<K>> {
  const control = type === 'closeDatabase' || type === 'closeAll' || type === 'cancelAutoImportBatch'
  if (stopping && !control) return Promise.reject(new Error('Database worker is stopping'))
  const timeoutMs = options.timeoutMs ?? getWorkerRequestTimeoutMs(type)
  const migration = mayMigrateMemberColumns(type)
  const task = new Promise<Result<K>>((resolve, reject) => {
    if (unconfirmedImport && isImportWriteRequest(type)) throw new Error(unconfirmedMessage)
    const target = payload as { sessionId?: string; sessionIds?: string[] } | undefined
    const sessionIds = target?.sessionIds ?? (target?.sessionId ? [target.sessionId] : [])
    if (
      type !== 'closeDatabase' &&
      deletingSessions.size &&
      (sessionIds.some((id) => deletingSessions.has(id)) || type === 'getAllSessions' || isImportWriteRequest(type))
    ) {
      throw Object.assign(new Error('Session deletion in progress'), { statusCode: 409 })
    }
    if (!worker) initWorker()
    const requestWorker = worker!
    const id = `req_${++requestIdCounter}`
    const restartOnTimeout = isRestartableReadOnlyRequestType(type)
    const completion = migration ? Promise.withResolvers<void>() : undefined
    if (completion) trackWork(completion.promise)
    const timeout =
      timeoutMs === null
        ? undefined
        : setTimeout(() => {
            // A legacy query may still be executing DDL. Expire only the caller in that case.
            if (!migration && !pendingRequests.delete(id)) return
            reject(new Error(`Worker request timeout: ${type}`))
            if (restartOnTimeout) terminateWorkerAfterQueryTimeout(type, requestWorker)
          }, timeoutMs)

    pendingRequests.set(id, {
      type,
      sessionIds,
      finish: completion?.resolve,
      resolve,
      reject,
      timeout,
      restartOnTimeout,
      onProgress: options.onProgress,
    })
    try {
      requestWorker.postMessage({ id, type, payload } satisfies WorkerMessage<K>)
    } catch (error) {
      pendingRequests.delete(id)
      if (timeout) clearTimeout(timeout)
      completion?.resolve()
      reject(error)
    }
  })
  return timeoutMs === null ? trackWork(task) : task
}

// The three-second deadline applies only to the close acknowledgement, never to unfinished writes or exit.
async function stopWorker(): Promise<void> {
  await Promise.allSettled([...activeWork])
  const current = worker
  if (current) {
    try {
      await sendToWorker('closeAll', {}, { timeoutMs: 3000 })
    } catch (error) {
      appLogger.warn('worker', 'Could not confirm database closure before termination', error)
    }
    if (worker === current) {
      worker = null
      rejectAllPending(new Error('Database worker is stopping'))
      await terminateThread(current)
    }
  }
  await Promise.all(terminating)
}

export function closeWorkerAsync(): Promise<void> {
  stopping ??= Promise.resolve().then(stopWorker)
  return stopping
}

// Keep queries from reopening a cached SQLite handle between closing it and unlinking the file.
export async function prepareWorkerSessionDelete(sessionId: string): Promise<() => void> {
  if (unconfirmedImport) throw Object.assign(new Error(unconfirmedMessage), { statusCode: 409 })
  if (
    deletingSessions.has(sessionId) ||
    [...pendingRequests.values()].some(
      (pending) =>
        pending.sessionIds.includes(sessionId) ||
        pending.type === 'getAllSessions' ||
        isImportWriteRequest(pending.type)
    )
  ) {
    throw Object.assign(new Error('Session in use'), { statusCode: 409 })
  }
  deletingSessions.add(sessionId)
  const release = () => deletingSessions.delete(sessionId)
  try {
    await closeDatabase(sessionId)
    return release
  } catch (error) {
    release()
    throw error
  }
}

export async function closeDatabase(sessionId: string): Promise<void> {
  if (terminating.size) await Promise.all(terminating)
  if (worker) await sendToWorker('closeDatabase', { sessionId })
}

export async function cancelAutoImportBatch(batchId: string): Promise<void> {
  if (worker) await sendToWorker('cancelAutoImportBatch', { batchId })
}
