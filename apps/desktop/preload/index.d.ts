import type { DesktopBridge } from './index'
declare global {
  interface Window {
    api: DesktopBridge['api']
    chatApi: DesktopBridge['chatApi']
    aiApi: DesktopBridge['aiApi']
    cacheApi: DesktopBridge['cacheApi']
    networkApi: DesktopBridge['networkApi']
    apiServerApi: DesktopBridge['apiServerApi']
    internalApi: DesktopBridge['internalApi']
    securityApi: DesktopBridge['securityApi']
  }
}
export type Api = DesktopBridge['api']
export type ChatApi = DesktopBridge['chatApi']
export type AiApi = DesktopBridge['aiApi']
export type ApiServerApi = DesktopBridge['apiServerApi']
export type CacheApi = DesktopBridge['cacheApi']
export type NetworkApi = DesktopBridge['networkApi']
export type InternalApi = DesktopBridge['internalApi']
export type { ApiServerConfig, ApiServerStatus, InternalEndpoint, ProxyConfig } from '../shared/ipc'
export type { AgentRuntimeStatus, SerializedErrorInfo, SecurityApi, TokenUsage } from '../shared/types'
export type { DesensitizeRule, PreprocessConfig } from './apis/ai'
export type {
  ProviderDefinition,
  ProviderKind,
  ModelDefinition,
  ModelCapability,
  ModelStatus,
  ModelRecommendedFor,
} from './index'
