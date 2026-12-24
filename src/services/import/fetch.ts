/**
 * FetchImportAdapter — 通过 HTTP + SSE 实现导入功能
 *
 * 用于 CLI serve Web 场景。
 */

import type { ImportProgress } from '@/types/base'
import type {
  ImportAdapter,
  ImportOptions,
  ImportResult,
  FormatInfo,
  MultiChatEntry,
  PreparedImportSourceResult,
  PreparedImportSource,
  PreparedFileSource,
  DemoProgress,
  DemoImportResult,
  IncrementalAnalysis,
  IncrementalImportResult,
  BatchImportItem,
  BatchImportItemResult,
  BatchImportProgress,
} from './types'
import { normalizeImportResult } from './types'
import { get, fetchWithAuth, getBaseUrl } from '../utils/http'

async function uploadError(response: Response): Promise<string> {
  if (response.status === 413) return 'error.upload_limit_exceeded'
  if (response.status === 400 && response.headers.get('content-type')?.includes('application/json')) {
    const data = await response.json().catch(() => null)
    return typeof data?.error === 'string' && data.error.startsWith('error.') ? data.error : 'error.import_failed'
  }
  return `HTTP ${response.status}: ${await response.text()}`
}

function incrementalRequest(file: File, sourceId?: string): RequestInit {
  if (sourceId !== undefined) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceId }) }
  }
  const form = new FormData()
  form.append('file', file)
  return { method: 'POST', body: form }
}

async function consumeSseStream<T>(res: Response, fallback: T, onProgress?: (p: ImportProgress) => void): Promise<T> {
  const reader = res.body?.getReader()
  if (!reader) return fallback

  const decoder = new TextDecoder()
  let buffer = ''
  let result: T = fallback
  let eventType = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const line of lines) {
      if (line.startsWith('event: ')) {
        eventType = line.slice(7).trim()
      } else if (line.startsWith('data: ')) {
        const data = JSON.parse(line.slice(6))
        if (eventType === 'progress') {
          onProgress?.(data as ImportProgress)
        } else if (eventType === 'done' || eventType === 'error') {
          result = data as T
        }
        eventType = ''
      }
    }
  }

  return result
}

export class FetchImportAdapter implements ImportAdapter {
  private activeBatch: { id: string; cancelRequested: boolean } | null = null

  private async requestBatchCancellation(batchId: string): Promise<void> {
    try {
      await fetchWithAuth(`${getBaseUrl()}/import/batch/${encodeURIComponent(batchId)}/cancel`, {
        method: 'POST',
      })
    } catch {
      // The import stream remains authoritative and will report the final item states.
    }
  }

  async importFile(
    file: File | string,
    options?: ImportOptions,
    onProgress?: (p: ImportProgress) => void
  ): Promise<ImportResult> {
    if (typeof file === 'string') {
      return { success: false, error: 'File path import is not supported in Web mode' }
    }

    if (options?.sourceId) return this.importPreparedChat(options.sourceId, undefined, onProgress, options)
    const form = new FormData()
    form.append('file', file)
    if (options?.formatId) form.append('formatId', options.formatId)
    if (options?.chatIndex !== undefined) form.append('chatIndex', String(options.chatIndex))
    if (options?.sessionGapThreshold !== undefined) {
      form.append('sessionGapThreshold', String(options.sessionGapThreshold))
    }

    const res = await fetchWithAuth(`${getBaseUrl()}/import`, { method: 'POST', body: form })

    if (!res.ok) {
      return { success: false, error: await uploadError(res) }
    }

    return normalizeImportResult(
      await consumeSseStream<ImportResult>(res, { success: false, error: 'Unknown error' }, onProgress)
    )
  }

  async importBatch(
    items: BatchImportItem[],
    options?: ImportOptions,
    onProgress?: (progress: BatchImportProgress) => void
  ): Promise<BatchImportItemResult[]> {
    if (items.some((item) => typeof item.file === 'string')) {
      return items.map((item) => ({
        id: item.id,
        status: 'failed',
        error: 'File path import is not supported in Web mode',
      }))
    }

    const form = new FormData()
    for (const item of items) form.append('files', item.file as File)
    if (options?.sessionGapThreshold !== undefined) {
      form.append('sessionGapThreshold', String(options.sessionGapThreshold))
    }

    const activeBatch = { id: crypto.randomUUID(), cancelRequested: false }
    this.activeBatch = activeBatch
    const settled: Array<BatchImportItemResult | undefined> = Array(items.length)
    let confirmed: BatchImportItemResult[] | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let terminalError = 'error.import_result_unconfirmed'
    try {
      const response = await fetchWithAuth(`${getBaseUrl()}/import/batch`, {
        method: 'POST',
        body: form,
        headers: { 'X-ChatLab-Import-Batch-Id': activeBatch.id },
      })
      if (activeBatch.cancelRequested) await this.requestBatchCancellation(activeBatch.id)
      if (!response.ok || !response.body) {
        const error = response.ok ? terminalError : await uploadError(response)
        return items.map((item) => ({
          id: item.id,
          status: 'failed',
          error,
        }))
      }

      reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let eventType = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7).trim()
            continue
          }
          if (!line.startsWith('data: ')) continue
          const data = JSON.parse(line.slice(6))
          if (eventType === 'batch-start') {
            onProgress?.({ index: data.index, event: 'start' })
          } else if (eventType === 'batch-progress') {
            onProgress?.({ index: data.index, event: 'progress', progress: data.progress })
          } else if (eventType === 'batch-complete') {
            const result = normalizeBatchResult(items, data.index, data.result)
            if (result.status !== 'success') settled[data.index] = result
            onProgress?.({ index: data.index, event: 'complete', result })
          } else if (eventType === 'done') {
            if (isCompleteBatch(data, items.length)) {
              confirmed = data.map((result, index) => normalizeBatchResult(items, index, result))
            }
          } else if (eventType === 'error') {
            terminalError = typeof data?.error === 'string' ? data.error : 'Batch import failed'
          }
          eventType = ''
        }
      }
    } catch {
      // A read can fail even after a complete done event. Only that event can confirm success.
    } finally {
      reader?.releaseLock()
      if (this.activeBatch === activeBatch) this.activeBatch = null
    }
    return (
      confirmed ?? items.map((item, index) => settled[index] ?? { id: item.id, status: 'failed', error: terminalError })
    )
  }

  cancelActiveImport(): void {
    if (!this.activeBatch) return
    this.activeBatch.cancelRequested = true
    void this.requestBatchCancellation(this.activeBatch.id)
  }

  async detectFormat(file: File | string): Promise<FormatInfo | null> {
    if (typeof file === 'string') return null
    const form = new FormData()
    form.append('file', file)
    const res = await fetchWithAuth(`${getBaseUrl()}/detect-format`, { method: 'POST', body: form })
    if (res.status === 413) throw new Error('error.upload_limit_exceeded')
    if (!res.ok) return null
    const data = (await res.json()) as { format: FormatInfo | null }
    return data.format
  }

  async scanMultiChatFile(file: File | string): Promise<MultiChatEntry[]> {
    if (typeof file === 'string') return []
    const form = new FormData()
    form.append('file', file)
    const res = await fetchWithAuth(`${getBaseUrl()}/scan-multi-chat`, { method: 'POST', body: form })
    if (!res.ok) return []
    const data = (await res.json()) as { chats: MultiChatEntry[] }
    return data.chats
  }

  async prepareImportSource(file: File | string): Promise<PreparedImportSourceResult> {
    if (typeof file === 'string') {
      return { success: false, error: 'File path import is not supported in Web mode' }
    }

    return this.prepareUpload<PreparedImportSource>(file, 'archive')
  }

  async prepareFileSource(file: File): Promise<PreparedFileSource> {
    const result = await this.prepareUpload<PreparedFileSource>(file, 'file')
    if (!result.success || !result.source) throw new Error(result.error || 'error.import_failed')
    return result.source
  }

  private async prepareUpload<T>(
    file: File,
    kind: 'file' | 'archive'
  ): Promise<{ success: boolean; source?: T; error?: string }> {
    const form = new FormData()
    form.append('file', file)
    const query = kind === 'file' ? '?kind=file' : ''
    const res = await fetchWithAuth(`${getBaseUrl()}/import-sources${query}`, { method: 'POST', body: form })
    if (res.status === 413 && kind === 'file') return { success: false, error: 'error.upload_limit_exceeded' }
    const data = await res.json().catch(() => null)
    if (!res.ok) return { success: false, error: data?.error || `HTTP ${res.status}` }
    return data ?? { success: false, error: 'Invalid import source response' }
  }

  async importPreparedChat(
    sourceId: string,
    chatId: string | undefined,
    onProgress?: (p: ImportProgress) => void,
    options?: ImportOptions
  ): Promise<ImportResult> {
    const res = await fetchWithAuth(`${getBaseUrl()}/import-sources/${encodeURIComponent(sourceId)}/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId,
        chatIndex: options?.chatIndex,
        formatId: options?.formatId,
        sessionGapThreshold: options?.sessionGapThreshold,
      }),
    })
    if (!res.ok) {
      return { success: false, error: await uploadError(res) }
    }
    return normalizeImportResult(
      await consumeSseStream<ImportResult>(res, { success: false, error: 'Unknown error' }, onProgress)
    )
  }

  async releaseImportSource(sourceId: string): Promise<void> {
    await fetchWithAuth(`${getBaseUrl()}/import-sources/${encodeURIComponent(sourceId)}`, {
      method: 'DELETE',
    })
  }

  getSupportedFormats(): Promise<FormatInfo[]> {
    return get('/supported-formats')
  }

  async importDemo(
    locale: string,
    onProgress?: (p: DemoProgress) => void,
    options?: ImportOptions
  ): Promise<DemoImportResult> {
    return new Promise((resolve) => {
      fetchWithAuth(`${getBaseUrl()}/demo/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locale,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          sessionGapThreshold: options?.sessionGapThreshold,
        }),
      })
        .then(async (resp) => {
          if (!resp.ok || !resp.body) {
            resolve({ success: false, error: `HTTP ${resp.status}` })
            return
          }

          const reader = resp.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''

          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })

            const lines = buffer.split('\n')
            buffer = lines.pop() || ''

            let eventType = ''
            for (const line of lines) {
              if (line.startsWith('event: ')) {
                eventType = line.slice(7).trim()
              } else if (line.startsWith('data: ')) {
                const data = JSON.parse(line.slice(6))
                if (eventType === 'progress') {
                  if (data.stage === 'downloading' || data.stage === 'importing') {
                    onProgress?.({ stage: data.stage })
                  }
                } else if (eventType === 'result') {
                  resolve(data as DemoImportResult)
                  return
                }
                eventType = ''
              }
            }
          }
          resolve({ success: false, error: 'Stream ended without result' })
        })
        .catch((e) => resolve({ success: false, error: String(e) }))
    })
  }

  async analyzeIncrementalImport(
    sessionId: string,
    file: File | string,
    sourceId?: string
  ): Promise<IncrementalAnalysis> {
    if (typeof file === 'string') {
      return { newMessageCount: 0, duplicateCount: 0, totalInFile: 0, error: 'File path not supported in Web mode' }
    }

    const res = await fetchWithAuth(
      `${getBaseUrl()}/sessions/${encodeURIComponent(sessionId)}/import/incremental/analyze`,
      incrementalRequest(file, sourceId)
    )

    if (!res.ok) {
      return { newMessageCount: 0, duplicateCount: 0, totalInFile: 0, error: await uploadError(res) }
    }

    return (await res.json()) as IncrementalAnalysis
  }

  async incrementalImport(
    sessionId: string,
    file: File | string,
    onProgress?: (p: ImportProgress) => void,
    sourceId?: string
  ): Promise<IncrementalImportResult> {
    if (typeof file === 'string') {
      return { success: false, newMessageCount: 0, error: 'File path not supported in Web mode' }
    }

    const res = await fetchWithAuth(
      `${getBaseUrl()}/sessions/${encodeURIComponent(sessionId)}/import/incremental`,
      incrementalRequest(file, sourceId)
    )

    if (!res.ok) {
      return { success: false, newMessageCount: 0, error: await uploadError(res) }
    }

    return consumeSseStream<IncrementalImportResult>(
      res,
      { success: false, newMessageCount: 0, error: 'Unknown error' },
      onProgress
    )
  }

  async importDirectory(
    source: File[] | string,
    options?: ImportOptions,
    onProgress?: (p: ImportProgress) => void
  ): Promise<ImportResult> {
    if (typeof source === 'string') {
      return { success: false, error: 'Directory path import is not supported in Web mode' }
    }

    if (source.length === 0) {
      return { success: false, error: 'No files in directory' }
    }

    const form = new FormData()
    for (const file of source) {
      form.append('files', file)
      form.append('relativePaths', file.webkitRelativePath || file.name)
    }
    if (options?.sessionGapThreshold !== undefined) {
      form.append('sessionGapThreshold', String(options.sessionGapThreshold))
    }

    const res = await fetchWithAuth(`${getBaseUrl()}/import-directory`, { method: 'POST', body: form })

    if (!res.ok) {
      return { success: false, error: await uploadError(res) }
    }

    return normalizeImportResult(
      await consumeSseStream<ImportResult>(res, { success: false, error: 'Unknown error' }, onProgress)
    )
  }
}

// CLI Web numbers files in upload order, independently of the caller's IDs.
function isCompleteBatch(data: unknown, size: number): data is BatchImportItemResult[] {
  if (!Array.isArray(data) || data.length !== size) return false
  return data.every((row, index) => {
    if (row?.id !== String(index)) return false
    if (row.status === 'failed' || row.status === 'cancelled') return true
    return (
      row.status === 'success' &&
      row.result?.success === true &&
      typeof row.result.sessionId === 'string' &&
      row.result.sessionId.length > 0
    )
  })
}

function normalizeBatchResult(items: BatchImportItem[], index: number, raw: any): BatchImportItemResult {
  const id = items[index]?.id ?? String(index)
  if (raw?.status === 'cancelled') return { id, status: 'cancelled' }
  if (raw?.status === 'success') {
    return { id, status: 'success', result: normalizeImportResult(raw.result) }
  }
  return {
    id,
    status: 'failed',
    error: raw?.error ?? raw?.result?.error ?? 'error.import_failed',
    result: raw?.result ? normalizeImportResult(raw.result) : undefined,
  }
}
