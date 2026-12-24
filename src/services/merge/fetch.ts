import type { FileParseInfo, ConflictCheckResult, MergeParams, MergeResult } from '@/types/format'
import { post } from '../utils/http'

export class FetchMergeAdapter {
  constructor(private readonly platform: 'electron' | 'cli-web') {}

  async parseFile(filePath: string) {
    if (this.platform !== 'electron') throw new Error('Local merge paths require Desktop')
    const preview = await post<FileParseInfo & { handle: string }>('/merge/parse', { filePath })
    if (!preview.handle) throw new Error('Missing merge handle')
    return preview
  }

  async exportSessions(sessionIds: string[]) {
    const result = await post<{
      success: boolean
      handles: Array<{ sessionId: string; handle: string }>
      error?: string
    }>('/sessions/export-for-merge', { sessionIds })
    if (!result.success) throw new Error(result.error || 'Session export failed')
    return result.handles.map(({ handle }) => handle)
  }

  checkConflicts(handles: string[]) {
    return post<ConflictCheckResult>('/merge/conflicts', { handles })
  }

  async execute(
    { handles, outputName, outputFormat = 'json', sessionGapThreshold }: MergeParams,
    originals: string[] = []
  ) {
    const result = await post<MergeResult>('/merge/execute', {
      handles,
      outputName,
      format: outputFormat,
      andImport: true,
      sessionGapThreshold,
    })
    if (
      !result.success ||
      typeof result.sessionId !== 'string' ||
      !result.sessionId.trim() ||
      originals.includes(result.sessionId)
    )
      throw new Error(result.error || 'error.import_result_unconfirmed')
    return result.sessionId
  }

  // Successful execution releases previews on the server. Only failed tasks need cleanup.
  async release(handles: string[]) {
    await Promise.allSettled(handles.map((handle) => post('/merge/clear', { handle })))
  }
}
