/**
 * 消息导出 IPC 处理器
 */

import type { IpcContext } from './types'
import * as worker from '../worker/workerManager'

export function registerMessagesHandlers(ctx: IpcContext): void {
  ctx.handleTask('ai:exportFilterResultToFile', async (_, params) => {
    if (
      !params ||
      typeof params.sessionId !== 'string' ||
      typeof params.outputDir !== 'string' ||
      !params.outputDir ||
      typeof params.sessionName !== 'string' ||
      (params.format !== undefined && !['txt', 'json', 'markdown'].includes(params.format))
    )
      return { success: false, error: 'Invalid export parameters' }
    try {
      return await worker.exportFilterResultToFile(params)
    } catch (error) {
      console.error('Failed to export filtered results:', error)
      return { success: false, error: String(error) }
    }
  })
}
