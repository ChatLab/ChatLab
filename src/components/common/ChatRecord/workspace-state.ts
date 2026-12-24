import { onScopeDispose } from 'vue'

/** A new query or scope disposal invalidates all of its pages and deferred view updates. */
export function useQueryVersion() {
  let version = 0
  function begin() {
    return ++version
  }
  onScopeDispose(begin)
  return {
    begin,
    get current() {
      return version
    },
    isCurrent: (candidate: number) => candidate === version,
  }
}

export type ChatRecordIndexState = 'loading' | 'ready' | 'missing' | 'error'

export type ChatRecordIndexAction = 'generate' | 'retry' | null

/**
 * Keep destructive index generation exclusive to a confirmed missing state.
 * Read failures must only offer a retry so existing summaries remain untouched.
 */
export function resolveChatRecordIndexAction(state: ChatRecordIndexState): ChatRecordIndexAction {
  if (state === 'missing') return 'generate'
  if (state === 'error') return 'retry'
  return null
}
