import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import 'dayjs/locale/zh-tw'
import 'dayjs/locale/en'
import 'dayjs/locale/ja'
import { type LocaleType, setLocale as setI18nLocale, getLocale, getDayjsLocale, isValidLocale } from '@/i18n'
import type { PreprocessConfig } from '@electron/preload/index'
import type { AIPreprocessConfig } from '@openchatlab/shared-types'
import { createPreferenceWriter } from '@/services/preferences/writer'
import type { PreferencesAdapter, PresentationPreferences, UiConfig } from '@/services/preferences/types'
import { useAIService, usePlatformService } from '@/services'
import { PLATFORM_CAPABILITIES } from '@/utils/platform-capabilities'
import { DEFAULT_INSIGHT_CARD_THEME, type InsightCardThemeId } from '@/utils/insight-card-theme'

const DESENSITIZE_RULES_SCHEMA_VERSION = 2

function serializeAiPreprocessConfig(config: PreprocessConfig): AIPreprocessConfig {
  return {
    ...config,
    desensitizeRulesSchemaVersion: DESENSITIZE_RULES_SCHEMA_VERSION,
    desensitizeBuiltinRuleOverrides: { ...(config.desensitizeBuiltinRuleOverrides ?? {}) },
    mergeWindowSeconds: config.mergeWindowSeconds ?? 180,
    desensitizeRules: config.desensitizeRules
      .filter((rule) => !rule.builtin)
      .map((rule) => ({
        ...rule,
        locales: [...rule.locales],
      })),
  }
}

export const useSettingsStore = defineStore(
  'settings',
  () => {
    const locale = ref<LocaleType>(getLocale())

    const uiConfig = ref<Required<UiConfig>>({
      default_session_tab: 'insights',
      session_gap_threshold: 1800,
      summary_strategy: 'standard',
    })
    const defaultSessionTab = computed(() => uiConfig.value.default_session_tab)
    let earlyEdits: Set<keyof UiConfig | 'locale'> | undefined = new Set()
    let saveConfig: ReturnType<typeof createPreferenceWriter<Partial<UiConfig>>> | undefined
    let saveLocale: ReturnType<typeof createPreferenceWriter<LocaleType>> | undefined
    let requestedLocale: LocaleType | undefined

    function bindPresentationSaves(service: PreferencesAdapter, onUnsaved: (retry: () => void) => void) {
      saveConfig = createPreferenceWriter<Partial<UiConfig>>(
        'ui',
        (patch) => service.saveUiConfig(patch),
        (previous, next) => ({ ...previous, ...next }),
        onUnsaved
      )
      saveLocale = createPreferenceWriter<LocaleType>(
        'locale',
        (lang) => {
          requestedLocale = lang
          return service.saveLocale(lang)
        },
        (_, next) => next,
        (retry) => {
          requestedLocale = undefined
          onUnsaved(retry)
        }
      )
    }

    async function flushPresentationSaves() {
      const results = await Promise.all([saveConfig?.flush(), saveLocale?.flush()])
      return !results.includes(false)
    }

    // Hydration has no persistence side effects. A late bootstrap must respect earlier edits.
    function applyPresentation(presentation: PresentationPreferences, includeLocale = true) {
      const config = presentation.uiConfig
      if (!earlyEdits?.has('default_session_tab')) uiConfig.value.default_session_tab = config.default_session_tab
      if (!earlyEdits?.has('session_gap_threshold')) uiConfig.value.session_gap_threshold = config.session_gap_threshold
      if (!earlyEdits?.has('summary_strategy')) uiConfig.value.summary_strategy = config.summary_strategy ?? 'standard'
      if (includeLocale && !earlyEdits?.has('locale') && isValidLocale(presentation.locale)) {
        locale.value = presentation.locale
        requestedLocale = presentation.locale
      }
      earlyEdits = undefined
    }

    function setUiConfig<K extends keyof UiConfig>(field: K, value: Required<UiConfig>[K]) {
      earlyEdits?.add(field)
      uiConfig.value[field] = value
      saveConfig?.({ [field]: value })
    }

    // The first-run default also needs a write. A selection already queued or saved needs no second one.
    function confirmLocale() {
      earlyEdits?.add('locale')
      if (requestedLocale === locale.value) return
      // The renderer and Electron can detect different system languages on the first launch.
      window.electron?.ipcRenderer.send('locale:change', locale.value)
      if (!saveLocale) return
      requestedLocale = locale.value
      saveLocale(locale.value)
    }

    const insightCardTheme = ref<InsightCardThemeId>(DEFAULT_INSIGHT_CARD_THEME)

    const debugMode = ref(false)

    function setDebugMode(enabled: boolean) {
      debugMode.value = enabled
      window.electron?.ipcRenderer.send('app:setDebugMode', enabled)
    }

    const aiPreprocessConfig = ref<PreprocessConfig>({
      dataCleaning: true,
      mergeConsecutive: true,
      mergeWindowSeconds: 180,
      blacklistKeywords: [],
      denoise: true,
      desensitize: true,
      desensitizeRulesSchemaVersion: DESENSITIZE_RULES_SCHEMA_VERSION,
      desensitizeBuiltinRuleOverrides: {},
      desensitizeRules: [],
      anonymizeNames: false,
    })

    /**
     * 确保脱敏规则已初始化（首次使用或升级时通过 IPC 从主进程获取）
     */
    async function ensureDesensitizeRules(): Promise<void> {
      const config = aiPreprocessConfig.value
      const language = locale.value
      const overrides = config.desensitizeBuiltinRuleOverrides
      const merged = await useAIService().mergeDesensitizeRules(
        JSON.parse(JSON.stringify(config.desensitizeRules)),
        language,
        { ...overrides }
      )
      if (
        config !== aiPreprocessConfig.value ||
        language !== locale.value ||
        overrides !== config.desensitizeBuiltinRuleOverrides
      ) {
        return ensureDesensitizeRules()
      }
      // Custom rules can be added or removed while the localized built-ins load.
      config.desensitizeRules = [
        ...merged.filter((rule) => rule.builtin),
        ...config.desensitizeRules.filter((rule) => !rule.builtin),
      ]
    }

    watch(aiPreprocessConfig, (_, previous) => {
      // Late hydration replaces the configuration with its persisted, custom-only rules.
      if (previous.desensitizeRules.some((rule) => rule.builtin)) void ensureDesensitizeRules()
    })

    /**
     * 切换语言
     */
    async function setLocale(newLocale: LocaleType) {
      locale.value = newLocale
      confirmLocale()

      setI18nLocale(newLocale)

      dayjs.locale(getDayjsLocale(newLocale))

      if (PLATFORM_CAPABILITIES.initializesLlm) await ensureDesensitizeRules()

      try {
        void usePlatformService()
          .trackDailyActive(newLocale)
          .catch(() => {})
      } catch {
        // Analytics is best-effort and can be unavailable during early startup or in tests.
      }
    }

    /**
     * 初始化语言设置
     * 应在应用启动时调用
     */
    async function initLocale() {
      const i18nLocale = getLocale()
      if (locale.value !== i18nLocale) {
        setI18nLocale(locale.value)
      }

      dayjs.locale(getDayjsLocale(locale.value))

      window.electron?.ipcRenderer.send('app:setDebugMode', debugMode.value)
    }

    return {
      locale,
      setLocale,
      confirmLocale,
      initLocale,
      uiConfig,
      setUiConfig,
      bindPresentationSaves,
      flushPresentationSaves,
      applyPresentation,
      defaultSessionTab,
      insightCardTheme,
      debugMode,
      setDebugMode,
      aiPreprocessConfig,
      ensureDesensitizeRules,
    }
  },
  {
    persist: {
      pick: ['debugMode', 'insightCardTheme'],
      storage: localStorage,
    },
    backendPersist: {
      pick: ['aiPreprocessConfig'],
      serialize: (state) => ({
        aiPreprocessConfig: serializeAiPreprocessConfig(state.aiPreprocessConfig as PreprocessConfig),
      }),
    },
  }
)
