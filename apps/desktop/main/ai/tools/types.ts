/**
 * AI Tools 类型定义
 */

import type { PreprocessConfig } from '@openchatlab/node-runtime'
import type { SemanticSearchToolService } from '@openchatlab/tools'

/** Owner 信息（当前用户在对话中的身份） */
export interface OwnerInfo {
  /** Owner 的 platformId */
  platformId: string
  /** Owner 的显示名称 */
  displayName: string
}

/**
 * 工具执行上下文
 * 包含执行工具时需要的所有上下文信息
 */
export interface ToolContext {
  /** 当前会话 ID（数据库文件名） */
  sessionId: string
  /** 时间过滤器 */
  timeFilter?: {
    startTs: number
    endTs: number
  }
  /** 用户配置的消息条数限制（工具获取消息时使用） */
  maxMessagesLimit?: number
  /** Owner 信息（当前用户在对话中的身份） */
  ownerInfo?: OwnerInfo
  /** 语言环境（用于工具返回结果的国际化） */
  locale?: string
  /** 聊天记录预处理配置（全局） */
  preprocessConfig?: PreprocessConfig
  /** 语义检索窄接口（仅当前会话可检索时由 runner 注入） */
  semanticIndexService?: SemanticSearchToolService
  abortSignal?: AbortSignal
  /** 搜索结果上下文：向前取多少条（默认 3） */
  searchContextBefore?: number
  /** 搜索结果上下文：向后取多少条（默认 3） */
  searchContextAfter?: number
  /** 单次工具返回的最大 token 数（基于 context window 动态计算） */
  maxToolResultTokens?: number
}
