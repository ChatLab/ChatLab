import type { PathProvider } from '@openchatlab/core'
import type { DatabaseManager, RuntimeIdentity, SessionRuntimeAdapter } from '@openchatlab/node-runtime'

/** Required runtime capabilities shared by REST and Web route groups. */
export interface RuntimeRouteContext {
  dbManager: DatabaseManager
  sessionAdapter: SessionRuntimeAdapter
  pathProvider: PathProvider
  getVersion: () => string

  isSessionBusy?: (sessionId: string) => boolean
  /** Close platform-owned handles and optionally hold admission until the deletion completes. */
  beforeDeleteSession?: (sessionId: string) => void | Promise<void | (() => void)>

  runtimeIdentity?: RuntimeIdentity
  /** Native binding path for better-sqlite3 (CLI native copy / Electron-ABI desktop copy). */
  nativeBinding?: string
  /** Read-only directory containing dictionaries bundled by the current runtime. */
  bundledNlpDictDir?: string
}
