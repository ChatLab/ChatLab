import { useSettingsStore } from '@/stores/settings'

export function getSessionGapThreshold(): number {
  return useSettingsStore().uiConfig.session_gap_threshold
}

export function getSummaryStrategy() {
  return useSettingsStore().uiConfig.summary_strategy
}
