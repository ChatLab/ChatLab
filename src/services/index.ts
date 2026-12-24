/**
 * Service 层统一入口
 *
 * 导出 initServices() 和各 useXxxService() composable。
 * 各 Phase 实施时在此追加导出。
 */

import { getRegisteredAdapter } from './registry'
import type { FetchMergeAdapter } from './merge/fetch'

export { initServices, detectPlatform, type Platform } from './registry'

export { useBrowserRuntimeService } from './browser-runtime/service'
export type { BrowserRuntimeServiceAdapter } from './browser-runtime/types'

export { useDataService } from './data/service'
export type { DataAdapter } from './data/types'
export type { PaginationParams, PaginatedResult, SQLResult, TableSchema, MessageLengthDistribution } from './data/types'

export function useMergeService() {
  return getRegisteredAdapter<FetchMergeAdapter>('merge')
}

export { useImportService } from './import/service'
export type {
  ImportAdapter,
  ImportOptions,
  ImportResult,
  AutoImportMode,
  AutoImportMatchMethod,
  AutoImportCreateReason,
  ImportDiagnosticsInfo,
  FormatInfo,
  MultiChatEntry,
  PreparedFileSource,
  PreparedImportChat,
  PreparedImportSource,
  PreparedImportSourceResult,
  DemoProgress,
  DemoImportResult,
  IncrementalAnalysis,
  IncrementalImportResult,
  BatchImportItem,
  BatchImportItemResult,
  BatchImportProgress,
} from './import/types'
export { useSessionIndexService } from './session-index/service'
export { useSemanticIndexService } from './semantic-index/service'
export type { ModelDownloadStatus } from './semantic-index/service'
export { SEARCH_MAX_RESULTS_MIN, SEARCH_MAX_RESULTS_MAX, SEARCH_MAX_RESULTS_DEFAULT } from './semantic-index/types'
export type {
  SemanticIndexConfig,
  SemanticIndexMode,
  SemanticIndexModelDownloadSource,
  SemanticIndexApiConfig,
  SemanticIndexSessionStatus,
  SemanticIndexStatusValue,
} from './semantic-index/types'
export type {
  SessionIndexAdapter,
  SessionStats,
  ChatSessionItem,
  SummaryResult,
  BatchSummaryResult,
  CanGenerateInfo,
} from './session-index/types'
export { useMessageService } from './message/service'
export type { MessageAdapter, TimeFilter, MessageRecord, PaginatedMessages, SearchResult } from './message/types'
export { useChatTopicsService } from './chat-topics/service'
export type {
  ChatTopicsAdapter,
  ChatTopicDay,
  ChatTopicPreflight,
  ChatTopicRangeKind,
  ChatTopicRun,
  CreateChatTopicsRequest,
} from './chat-topics/types'
export { usePlatformService } from './platform/service'
export type { PlatformAdapter, RemoteConfigResult } from './platform/types'
export { useAIService } from './ai/service'
export { usePreferencesService } from './preferences/service'
export { useNavigationLayoutService } from './navigation-layout/service'
export type { NavigationLayoutAdapter } from './navigation-layout/types'
export { useLLMService } from './llm/service'
export type {
  LLMServiceAdapter,
  AIServiceConfigDisplay,
  AIServiceConfigInput,
  ModelSlot,
  LLMProvider,
  ProviderRegistryItem,
  ModelCatalogItem,
  CustomProviderInput,
  CustomModelInput,
} from './llm/types'
export { useAssistantService } from './assistant/service'
export type { AssistantServiceAdapter } from './assistant/types'
export { useSkillService } from './skill/service'
export type { SkillServiceAdapter } from './skill/types'
export type {
  PreferencesAdapter,
  PresentationPreferences,
  Preferences,
  UiConfig,
  AIGlobalSettings,
  AIPreprocessConfig,
  WordFilterScheme as PreferencesWordFilterScheme,
} from './preferences/types'
export type {
  AIAdapter,
  AIChat,
  AIMessage,
  AIEntityRef,
  AIMessageRole,
  ContentBlock,
  TokenUsageData,
  DesensitizeRule,
  ToolCatalogEntry,
  ToolExecuteResult,
  ExportFilterParams,
  AiSQLResult,
  AiSchemaTable,
} from './ai/types'
