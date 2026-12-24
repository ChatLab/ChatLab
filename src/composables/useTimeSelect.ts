/**
 * useTimeSelect — 管理 TimeSelect 组件的状态、派生计算与 URL 同步
 *
 * 从 private-chat/index.vue 和 group-chat/index.vue 中提取的共通逻辑，
 * 消除两个页面间 ~50 行重复代码。
 */
import { ref, computed, watch } from 'vue'
import type { Ref } from 'vue'
import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'
import type { TimeRangeValue, TimeSelectState, TimeSelectMode } from '@/components/common/TimeSelect.vue'
import { abortAnalyticsRequests } from '@/services/utils/http'

/**
 * 模块级缓存：按 sessionId 保存用户最后设置的时间筛选状态。
 * 解决从设置页/AI 对话等页面切回聊天分析页时时间筛选被重置的问题。
 */
const timeStateCache = new Map<string, Partial<TimeSelectState>>()

interface UseTimeSelectOptions {
  /** 当前激活的 Tab ref（用于 URL 同步） */
  activeTab: Ref<string>
  /** 是否处于初始加载（URL 同步 guard） */
  isInitialLoad: Ref<boolean>
  /** 当前会话 ID ref（用于 timeRangeValue watch guard） */
  currentSessionId: Readonly<Ref<string | null>>
  /** timeRangeValue 变化时的回调（通常用于重新加载分析数据） */
  onTimeRangeChange?: () => void
}

export function useTimeSelect(route: RouteLocationNormalizedLoaded, router: Router, options: UseTimeSelectOptions) {
  const { activeTab, isInitialLoad, currentSessionId, onTimeRangeChange } = options

  // ==================== 核心状态 ====================

  /** TimeSelect v-model 绑定值 */
  const timeRangeValue = ref<TimeRangeValue | null>(null)

  /** 完整时间范围（由 TimeSelect 通过 emit 设置） */
  const fullTimeRange = ref<{ start: number; end: number } | null>(null)

  /** 可选年份列表（由 TimeSelect 通过 emit 设置，群聊洞察视图需要） */
  const availableYears = ref<number[]>([])
  const timeSelectVersion = ref(0)
  let lastNotifiedTimeRangeKey: string | null = null

  // ==================== 派生计算 ====================

  /** 时间过滤参数（用于 API 调用） */
  const timeFilter = computed(() => {
    const v = timeRangeValue.value
    if (!v) return undefined
    return { startTs: v.startTs, endTs: v.endTs }
  })

  /** Tab 内容 key（确保时间筛选切换时组件能正确刷新） */
  const timeFilterKey = computed(() => {
    const v = timeRangeValue.value
    if (!v) return 'init'
    return `${v.startTs}-${v.endTs}`
  })

  /**
   * 从 URL query 构建 TimeSelect 初始状态。
   * 优先级：URL 参数 > 缓存（上次用户设置）> 默认值（最近一年）
   */
  const initialTimeState = computed<Partial<TimeSelectState>>(() => {
    const q = route.query
    const m = q.timeMode as TimeSelectMode | undefined
    if (m) {
      return {
        mode: m,
        recentDays: q.timeDays ? Number(q.timeDays) : undefined,
        year: q.timeYear ? Number(q.timeYear) : undefined,
        quarterYear: q.timeYear ? Number(q.timeYear) : undefined,
        quarter: q.timeQuarter ? Number(q.timeQuarter) : undefined,
        customStart: (q.timeStart as string) || undefined,
        customEnd: (q.timeEnd as string) || undefined,
      }
    }
    if (currentSessionId.value && timeStateCache.has(currentSessionId.value)) {
      return timeStateCache.get(currentSessionId.value)!
    }
    return {
      mode: 'recent',
      recentDays: 365,
    }
  })

  // ==================== URL 同步 ====================

  watch([activeTab, timeRangeValue], ([newTab, newTimeRange]) => {
    if (isInitialLoad.value || !currentSessionId.value) return
    if (!newTimeRange) {
      if (route.query.tab !== newTab) void router.replace({ query: { ...route.query, tab: newTab } })
      return
    }

    const state = (newTimeRange as TimeRangeValue).state
    const query: Record<string, string | number | undefined> = {
      tab: newTab as string,
      timeMode: state.mode,
      timeDays: undefined,
      timeYear: undefined,
      timeQuarter: undefined,
      timeStart: undefined,
      timeEnd: undefined,
    }
    if (state.mode === 'recent') query.timeDays = state.recentDays
    if (state.mode === 'year') query.timeYear = state.year
    if (state.mode === 'quarter') {
      query.timeYear = state.quarterYear
      query.timeQuarter = state.quarter
    }
    if (state.mode === 'custom') {
      query.timeStart = state.customStart
      query.timeEnd = state.customEnd
    }

    router.replace({ query: { ...route.query, ...query } })
  })

  // ==================== timeRangeValue 变化监听 ====================

  watch(
    timeRangeValue,
    (val) => {
      if (!val || !currentSessionId.value) return
      // 重新挂载 TimeSelect 会生成等价的新对象；仍保存 UI 状态，但不重复取消和加载同一范围。
      const timeRangeKey = `${currentSessionId.value}:${timeSelectVersion.value}:${val.startTs}:${val.endTs}`
      timeStateCache.set(currentSessionId.value, val.state)
      if (timeRangeKey === lastNotifiedTimeRangeKey) return
      lastNotifiedTimeRangeKey = timeRangeKey
      // 新筛选生效前，作废上一批仍在途的分析请求：释放连接、避免过期结果回写。
      // 此 watch 在父页面 setup 阶段注册，早于子分析组件，确保子组件随后发起的新请求绑定新 epoch。
      abortAnalyticsRequests()
      onTimeRangeChange?.()
    },
    { immediate: true }
  )

  // ==================== 重置方法 ====================

  /** 切换会话时调用，清空时间范围状态 */
  function resetTimeRange() {
    lastNotifiedTimeRangeKey = null
    timeRangeValue.value = null
    fullTimeRange.value = null
    availableYears.value = []
  }

  return {
    // 状态
    timeRangeValue,
    fullTimeRange,
    availableYears,
    timeSelectVersion,
    // 派生计算
    timeFilter,
    timeFilterKey,
    initialTimeState,
    // 方法
    resetTimeRange,
  }
}
