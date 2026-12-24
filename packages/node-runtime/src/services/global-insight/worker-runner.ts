import { AnalysisWorkers } from '../analysis-worker'
import { existsSync } from 'node:fs'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import type { PathProvider } from '@openchatlab/core'
import type { AnnualSummaryRange } from '@openchatlab/shared-types'
import type { RuntimeIdentity } from '../../data-dir-compat'
import { snapshotPathProvider } from '../../semantic-index/static-path-provider'
import type { AnnualSummaryComputeProgress, AnnualSummarySnapshot } from './types'
import type { TimeInvestmentSnapshot } from './time-investment-types'

type ModuleWorkerOptions = WorkerOptions & { type: 'module' }
type EntryExists = (url: URL) => boolean

export interface AnnualSummaryRunnerOptions {
  signature: string
  range: AnnualSummaryRange
  excludedSessionIds: readonly string[]
  onProgress: (progress: AnnualSummaryComputeProgress) => void
  signal: AbortSignal
}

export type AnnualSummaryComputeRunner = (options: AnnualSummaryRunnerOptions) => Promise<AnnualSummarySnapshot>
export type TimeInvestmentComputeRunner = (options: AnnualSummaryRunnerOptions) => Promise<TimeInvestmentSnapshot>

export interface AnnualSummaryWorkerRunnerOptions {
  pathProvider: PathProvider
  runtimeIdentity?: RuntimeIdentity
  nativeBinding?: string
  workerEntryUrl?: string | URL
  workers?: AnalysisWorkers
}

export function resolveDefaultAnnualSummaryWorkerEntryUrl(
  currentModuleUrl: string | URL = import.meta.url,
  entryExists: EntryExists = (url) => existsSync(url)
): URL {
  const moduleUrl = typeof currentModuleUrl === 'string' ? currentModuleUrl : currentModuleUrl.href
  if (moduleUrl.endsWith('.ts')) return new URL('./worker-entry.ts', moduleUrl)
  if (moduleUrl.endsWith('.mjs')) return new URL('./global-insight-worker.mjs', moduleUrl)
  const sibling = new URL('./worker-entry.js', moduleUrl)
  return entryExists(sibling) ? sibling : new URL('./global-insight-worker.js', moduleUrl)
}

export function createAnnualSummaryWorkerRunner(options: AnnualSummaryWorkerRunnerOptions): AnnualSummaryComputeRunner {
  const workers = options.workers ?? new AnalysisWorkers()
  return ({ signature, range, excludedSessionIds, signal, onProgress }) =>
    workers.run<AnnualSummarySnapshot, AnnualSummaryComputeProgress>(
      () =>
        createWorker(
          {
            paths: snapshotPathProvider(options.pathProvider),
            runtimeIdentity: options.runtimeIdentity,
            nativeBinding: options.nativeBinding,
            signature,
            range,
            excludedSessionIds,
          },
          options.workerEntryUrl
        ),
      signal,
      onProgress,
      'annual summary'
    )
}

export function createTimeInvestmentWorkerRunner(
  options: AnnualSummaryWorkerRunnerOptions
): TimeInvestmentComputeRunner {
  const workers = options.workers ?? new AnalysisWorkers()
  return ({ signature, range, excludedSessionIds, signal, onProgress }) =>
    workers.run<TimeInvestmentSnapshot, AnnualSummaryComputeProgress>(
      () =>
        createWorker(
          {
            reportType: 'time-investment',
            paths: snapshotPathProvider(options.pathProvider),
            runtimeIdentity: options.runtimeIdentity,
            nativeBinding: options.nativeBinding,
            signature,
            range,
            excludedSessionIds,
          },
          options.workerEntryUrl
        ),
      signal,
      onProgress,
      'time investment'
    )
}

function createWorker(workerData: unknown, entryUrlInput?: string | URL): Worker {
  const entryUrl = entryUrlInput
    ? typeof entryUrlInput === 'string'
      ? new URL(entryUrlInput)
      : entryUrlInput
    : resolveDefaultAnnualSummaryWorkerEntryUrl()
  if (!entryUrl.href.endsWith('.ts')) return new Worker(entryUrl, { workerData })
  const bootstrap = `
    import { register } from 'tsx/esm/api';
    register();
    await import(${JSON.stringify(entryUrl.href)});
  `
  const workerOptions: ModuleWorkerOptions = { eval: true, type: 'module', workerData, execArgv: [] }
  return new Worker(bootstrap, workerOptions)
}
