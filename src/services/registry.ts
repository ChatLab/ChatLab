/**
 * Service Registry — 平台检测与 Adapter 实例管理
 *
 * 应用启动时调用 initServices()，根据运行平台创建并注册
 * 各领域 Adapter。各 useXxxService() composable 通过
 * getAdapter<T>(key) 获取已注册的实例。
 */

import { IS_ELECTRON, IS_WEB_WASM } from '@/utils/platform'

export type Platform = 'electron' | 'cli-web' | 'web-wasm'

export interface PlatformFlags {
  isElectron: boolean
  isWebWasm: boolean
}

interface ServiceAdapterRegistrar {
  register(key: string, adapter: unknown): void
}

export interface InitServicesOptions {
  initializeWebWasm?: (registry: ServiceAdapterRegistrar) => void | Promise<void>
}

export function detectPlatform(flags: PlatformFlags = { isElectron: IS_ELECTRON, isWebWasm: IS_WEB_WASM }): Platform {
  if (flags.isElectron) return 'electron'
  if (flags.isWebWasm) return 'web-wasm'
  return 'cli-web'
}

const adapters = new Map<string, unknown>()
let _initialized = false

export function registerAdapter<T>(key: string, instance: T): void {
  adapters.set(key, instance)
}

export function getRegisteredAdapter<T>(key: string): T {
  const adapter = adapters.get(key)
  if (!adapter) {
    throw new Error(`[services] Adapter "${key}" not registered. Call initServices() first.`)
  }
  return adapter as T
}

export function isInitialized(): boolean {
  return _initialized
}

/**
 * 初始化所有 Service Adapter。
 * 应用启动时调用一次（App.vue 或 main.ts）。
 */
export async function initServices(options: InitServicesOptions = {}): Promise<void> {
  if (_initialized) return

  // Keep compile-time flags in this branch so each build drops adapters for
  // the other platforms instead of shipping their runtime dependencies.
  if (IS_WEB_WASM) {
    await initializeWebWasmServices(options.initializeWebWasm)
  } else if (IS_ELECTRON) {
    await initElectronAdapters()
  } else {
    await initCliWebAdapters()
  }

  _initialized = true
}

export async function initializeWebWasmServices(initialize: InitServicesOptions['initializeWebWasm']): Promise<void> {
  if (!initialize) {
    throw new Error('[services] Web WASM initializer is required')
  }
  await initialize({ register: registerAdapter })
}

/**
 * Electron adapters: Internal HTTP Server is a hard dependency.
 * data/message/preferences/ai-streaming use Fetch/SSE; import stays on IPC.
 */
async function initElectronAdapters(): Promise<void> {
  const [
    { FetchDataAdapter },
    { FetchMergeAdapter },
    { ElectronPlatformAdapter },
    { getDesktopBridge },
    { ElectronImportAdapter },
    { TelemetryImportAdapter },
    { FetchSessionIndexAdapter },
    { FetchMessageAdapter },
    { FetchChatTopicsAdapter },
    { ElectronAIAdapter },
    { FetchPreferencesAdapter },
    { FetchLLMAdapter },
    { FetchAssistantAdapter },
    { FetchSkillAdapter },
    { FetchCacheAdapter },
    { FetchNavigationLayoutAdapter },
  ] = await Promise.all([
    import('./data/fetch'),
    import('./merge/fetch'),
    import('./platform/electron'),
    import('./desktop'),
    import('./import/electron'),
    import('./import/telemetry'),
    import('./session-index/fetch'),
    import('./message/fetch'),
    import('./chat-topics/fetch'),
    import('./ai/electron'),
    import('./preferences/fetch'),
    import('./llm/fetch'),
    import('./assistant/fetch'),
    import('./skill/fetch'),
    import('./cache/fetch'),
    import('./navigation-layout/fetch'),
  ])

  registerAdapter('data', new FetchDataAdapter())

  const desktop = getDesktopBridge()
  if (!desktop) throw new Error('[services] Desktop bridge is unavailable')
  registerAdapter('desktop', desktop)
  const platformAdapter = new ElectronPlatformAdapter(desktop.window)
  registerAdapter('platform', platformAdapter)

  registerAdapter('import', new TelemetryImportAdapter(new ElectronImportAdapter(), platformAdapter))
  registerAdapter('session-index', new FetchSessionIndexAdapter())
  registerAdapter('message', new FetchMessageAdapter())
  registerAdapter('chat-topics', new FetchChatTopicsAdapter())
  registerAdapter('ai', new ElectronAIAdapter())
  registerAdapter('preferences', new FetchPreferencesAdapter())
  registerAdapter('llm', new FetchLLMAdapter())
  registerAdapter('assistant-crud', new FetchAssistantAdapter())
  registerAdapter('skill-crud', new FetchSkillAdapter())
  registerAdapter('cache', new FetchCacheAdapter())
  registerAdapter('navigation-layout', new FetchNavigationLayoutAdapter())

  registerAdapter('merge', new FetchMergeAdapter('electron'))
}

async function initCliWebAdapters(): Promise<void> {
  const [
    { FetchDataAdapter },
    { FetchMergeAdapter },
    { CliWebPlatformAdapter },
    { FetchImportAdapter },
    { TelemetryImportAdapter },
    { FetchSessionIndexAdapter },
    { FetchMessageAdapter },
    { FetchChatTopicsAdapter },
    { FetchAIAdapter },
    { FetchPreferencesAdapter },
    { FetchLLMAdapter },
    { FetchAssistantAdapter },
    { FetchSkillAdapter },
    { FetchCacheAdapter },
    { FetchNavigationLayoutAdapter },
  ] = await Promise.all([
    import('./data/fetch'),
    import('./merge/fetch'),
    import('./platform/cli-web'),
    import('./import/fetch'),
    import('./import/telemetry'),
    import('./session-index/fetch'),
    import('./message/fetch'),
    import('./chat-topics/fetch'),
    import('./ai/fetch'),
    import('./preferences/fetch'),
    import('./llm/fetch'),
    import('./assistant/fetch'),
    import('./skill/fetch'),
    import('./cache/fetch'),
    import('./navigation-layout/fetch'),
  ])

  registerAdapter('data', new FetchDataAdapter())

  const platformAdapter = new CliWebPlatformAdapter()
  registerAdapter('platform', platformAdapter)

  registerAdapter('import', new TelemetryImportAdapter(new FetchImportAdapter(), platformAdapter))
  registerAdapter('session-index', new FetchSessionIndexAdapter())
  registerAdapter('message', new FetchMessageAdapter())
  registerAdapter('chat-topics', new FetchChatTopicsAdapter())
  registerAdapter('ai', new FetchAIAdapter())
  registerAdapter('preferences', new FetchPreferencesAdapter())
  registerAdapter('llm', new FetchLLMAdapter())
  registerAdapter('assistant-crud', new FetchAssistantAdapter())
  registerAdapter('skill-crud', new FetchSkillAdapter())
  registerAdapter('cache', new FetchCacheAdapter())
  registerAdapter('navigation-layout', new FetchNavigationLayoutAdapter())

  registerAdapter('merge', new FetchMergeAdapter('cli-web'))
}
