import { AnalysisWorkers } from '../analysis-worker'
import { Worker } from 'node:worker_threads'
import type { WorkerOptions } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import type { PathProvider } from '@openchatlab/core'
import type { RuntimeIdentity } from '../../data-dir-compat'
import { snapshotPathProvider } from '../../semantic-index/static-path-provider'
import type { ContactsComputeProgress, ContactsSnapshot } from './compute'
import type { ContactsComputeRunner } from './service'

export interface ContactsWorkerRunnerOptions {
  pathProvider: PathProvider
  runtimeIdentity?: RuntimeIdentity
  nativeBinding?: string
  workerEntryUrl?: string | URL
  workers?: AnalysisWorkers
}

type ModuleWorkerOptions = WorkerOptions & { type: 'module' }
type EntryExists = (url: URL) => boolean

export function resolveDefaultContactsWorkerEntryUrl(
  currentModuleUrl: string | URL = import.meta.url,
  entryExists: EntryExists = (url) => existsSync(url)
): URL {
  const moduleUrl = typeof currentModuleUrl === 'string' ? currentModuleUrl : currentModuleUrl.href
  if (moduleUrl.endsWith('.ts')) return new URL('./worker-entry.ts', moduleUrl)
  if (moduleUrl.endsWith('.mjs')) return new URL('./contacts-worker.mjs', moduleUrl)

  const siblingWorkerEntry = new URL('./worker-entry.js', moduleUrl)
  return entryExists(siblingWorkerEntry) ? siblingWorkerEntry : new URL('./contacts-worker.js', moduleUrl)
}

function normalizeWorkerEntryUrl(entryUrl?: string | URL): URL {
  if (!entryUrl) return resolveDefaultContactsWorkerEntryUrl()
  return typeof entryUrl === 'string' ? new URL(entryUrl) : entryUrl
}

function createWorker(workerData: unknown, entryUrlInput?: string | URL): Worker {
  const entryUrl = normalizeWorkerEntryUrl(entryUrlInput)
  if (!entryUrl.href.endsWith('.ts')) return new Worker(entryUrl, { workerData })

  const bootstrap = `
    import { register } from 'tsx/esm/api';
    register();
    await import(${JSON.stringify(entryUrl.href)});
  `
  const options: ModuleWorkerOptions = {
    eval: true,
    type: 'module',
    workerData,
    execArgv: [],
  }
  return new Worker(bootstrap, options)
}

export function createContactsWorkerRunner(options: ContactsWorkerRunnerOptions): ContactsComputeRunner {
  const workers = options.workers ?? new AnalysisWorkers()
  return ({ signature, timeRangePreset, signal, onProgress }) =>
    workers.run<ContactsSnapshot, ContactsComputeProgress>(
      () =>
        createWorker(
          {
            paths: snapshotPathProvider(options.pathProvider),
            runtimeIdentity: options.runtimeIdentity,
            nativeBinding: options.nativeBinding,
            signature,
            timeRangePreset,
          },
          options.workerEntryUrl
        ),
      signal,
      onProgress,
      'contacts'
    )
}
