/**
 * Demo 示例数据下载与导入 IPC 处理器
 */

import { importDemoSessions, type DemoImportProgress } from '@openchatlab/node-runtime'
import * as worker from '../worker/workerManager'
import { replyToPage, type IpcContext } from './types'

export function registerDemoHandlers(ctx: IpcContext): void {
  /**
   * 下载并导入 Demo 示例数据
   * 返回群聊和私聊的 sessionId
   */
  ctx.handleTask(
    'demo:downloadAndImport',
    async (
      event,
      locale: string,
      options?: { sessionGapThreshold?: number }
    ): Promise<{
      success: boolean
      groupSessionId?: string
      privateSessionIds?: string[]
      error?: string
    }> => {
      const send = replyToPage(event)
      const sendProgress = (progress: DemoImportProgress) => {
        send('demo:progress', progress)
      }

      return importDemoSessions({
        locale: locale === 'cn' ? 'cn' : 'en',
        tempPrefix: 'desktop-demo-',
        importFile: (filePath) =>
          worker.streamImport(filePath, undefined, undefined, undefined, options?.sessionGapThreshold),
        deleteSession: (sessionId) => worker.deleteImportedSession(sessionId),
        onProgress: sendProgress,
      })
    }
  )
}
