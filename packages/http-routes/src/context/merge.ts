import type { importMergedSession, MergeSessionCache } from '@openchatlab/node-runtime'

/** Optional merge capabilities. Routes are skipped when mergeSessionCache is absent. */
export interface MergeRouteContext {
  mergeSessionCache?: MergeSessionCache
  streamImport?: typeof importMergedSession
}
