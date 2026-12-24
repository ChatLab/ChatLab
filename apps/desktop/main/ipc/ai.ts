/**
 * AI IPC handlers — Electron-only subset
 *
 * Most AI functionality has been migrated to shared HTTP/SSE routes.
 * This file retains only the debug mode toggle.
 */
import { aiLogger, setDebugMode } from '../ai/logger'
import type { IpcContext } from './types'

export function registerAIHandlers(ctx: IpcContext): void {
  console.log('[IPC] Registering AI handlers...')

  // ==================== Debug 模式 ====================

  ctx.on('app:setDebugMode', (_, enabled: boolean) => {
    if (typeof enabled !== 'boolean') return
    setDebugMode(enabled)
    aiLogger.info('Config', `Debug mode ${enabled ? 'enabled' : 'disabled'}`)
  })

  // Desensitize rules, LLM chat, estimateContextTokens, tool testing
  // have all been migrated to shared HTTP routes.
}
