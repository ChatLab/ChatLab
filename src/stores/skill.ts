/**
 * 技能管理 Store
 * 管理技能列表缓存、配置 CRUD、云端市场
 */

import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { usePlatformService, useSkillService } from '@/services'
import { CHART_CAPABILITY_SKILL_ID } from '@openchatlab/core'

import { CHATLAB_SITE_BASE } from '@/utils/chatlabSiteLocale'
const CLOUD_MARKET_BASE_URL = CHATLAB_SITE_BASE
const LOCALE_PATH_MAP: Record<string, string> = { 'zh-CN': 'cn', 'zh-TW': 'cn', 'en-US': 'en', 'ja-JP': 'ja' }

export interface SkillSummary {
  id: string
  name: string
  description: string
  tags: string[]
  chatScope: 'all' | 'group' | 'private'
  tools: string[]
  builtinId?: string
}

export interface SkillConfigFull {
  id: string
  name: string
  description: string
  tags: string[]
  chatScope: 'all' | 'group' | 'private'
  prompt: string
  tools: string[]
  builtinId?: string
}

export interface BuiltinSkillInfo extends SkillSummary {
  imported: boolean
  hasUpdate: boolean
}

export interface CloudSkillItem {
  id: string
  name: string
  description: string
  chatScope: 'all' | 'group' | 'private'
  tags: string[]
  path: string
}

export const useSkillStore = defineStore('skill', () => {
  const skills = ref<SkillSummary[]>([])
  const isLoaded = ref(false)

  /** @deprecated 本地内置目录已清空，保留兼容 */
  const builtinCatalog = ref<BuiltinSkillInfo[]>([])

  /** 云端市场目录 */
  const cloudCatalog = ref<CloudSkillItem[]>([])
  const cloudLoading = ref(false)
  const cloudError = ref<string | null>(null)
  let catalogRequest = 0

  function getChartCapabilitySkillSummary(locale: string): SkillSummary {
    const isZh = locale.startsWith('zh')
    return {
      id: CHART_CAPABILITY_SKILL_ID,
      name: isZh ? '绘图助手' : 'Chart Assistant',
      description: isZh ? '按本轮问题生成灵活的聊天数据图表' : 'Generate flexible charts for this chat question',
      tags: [isZh ? '图表' : 'chart'],
      chatScope: 'all',
      tools: ['render_chart', 'get_schema'],
      builtinId: CHART_CAPABILITY_SKILL_ID,
    }
  }

  function getAvailableSkills(chatType: 'group' | 'private', locale: string) {
    return [
      getChartCapabilitySkillSummary(locale),
      ...skills.value.filter((skill) => skill.chatScope === 'all' || skill.chatScope === chatType),
    ]
  }

  /** 云端目录中标注导入状态 */
  const cloudCatalogWithStatus = computed(() => {
    const localIds = new Set(skills.value.map((s) => s.id))
    return cloudCatalog.value.map((item) => ({
      ...item,
      imported: localIds.has(item.id),
    }))
  })

  async function loadSkills(): Promise<void> {
    try {
      skills.value = await useSkillService().getAll()
      isLoaded.value = true
    } catch (error) {
      console.error('[SkillStore] Failed to load skills:', error)
    }
  }

  /** @deprecated 本地内置目录已清空，保留兼容 */
  async function loadBuiltinCatalog(): Promise<void> {
    try {
      builtinCatalog.value = await useSkillService().getBuiltinCatalog()
    } catch (error) {
      console.error('[SkillStore] Failed to load builtin catalog:', error)
    }
  }

  // ==================== 云端市场 ====================

  async function fetchCloudCatalog(locale: string): Promise<void> {
    const request = ++catalogRequest
    const langPath = LOCALE_PATH_MAP[locale] ?? 'en'
    const url = `${CLOUD_MARKET_BASE_URL}/${langPath}/skill.json`

    cloudLoading.value = true
    cloudError.value = null

    try {
      const result = await usePlatformService().fetchRemoteConfig(url)
      if (request !== catalogRequest) return
      if (!result.success || !result.data) {
        cloudError.value = result.error || 'Failed to fetch cloud catalog'
        cloudCatalog.value = []
        return
      }

      const data = result.data as CloudSkillItem[]
      if (!Array.isArray(data)) {
        cloudError.value = 'Invalid catalog format'
        cloudCatalog.value = []
        return
      }

      cloudCatalog.value = data.filter((item) => item.id && item.name && item.path)
    } catch (error) {
      if (request !== catalogRequest) return
      cloudError.value = String(error)
      cloudCatalog.value = []
    } finally {
      if (request === catalogRequest) cloudLoading.value = false
    }
  }

  async function importFromCloud(item: CloudSkillItem): Promise<{ success: boolean; error?: string }> {
    const mdUrl = `${CLOUD_MARKET_BASE_URL}${item.path}`

    try {
      const mdResult = await usePlatformService().fetchRemoteConfig(mdUrl)
      if (!mdResult.success || typeof mdResult.data !== 'string') {
        return { success: false, error: mdResult.error || 'Failed to fetch skill content' }
      }

      const result = await useSkillService().importFromMd(mdResult.data)
      if (result.success) {
        await loadSkills()
      }
      return result
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  function isCloudItemImported(id: string): boolean {
    return skills.value.some((s) => s.id === id)
  }

  // ==================== 基础 CRUD ====================

  async function getSkillConfig(id: string, locale: string): Promise<SkillConfigFull | null> {
    if (id === CHART_CAPABILITY_SKILL_ID) {
      const skill = getChartCapabilitySkillSummary(locale)
      return {
        ...skill,
        prompt: '',
        builtinId: CHART_CAPABILITY_SKILL_ID,
      }
    }
    try {
      return await useSkillService().getConfig(id)
    } catch (error) {
      console.error('[SkillStore] Failed to get skill config:', error)
      return null
    }
  }

  async function updateSkill(id: string, rawMd: string): Promise<{ success: boolean; error?: string }> {
    try {
      const result = await useSkillService().update(id, rawMd)
      if (result.success) await loadSkills()
      return result
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  async function createSkill(rawMd: string): Promise<{ success: boolean; id?: string; error?: string }> {
    try {
      const result = await useSkillService().create(rawMd)
      if (result.success) await loadSkills()
      return result
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  async function deleteSkill(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const result = await useSkillService().delete(id)
      if (result.success) await loadSkills()
      return result
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  async function importSkill(builtinId: string): Promise<{ success: boolean; id?: string; error?: string }> {
    try {
      const result = await useSkillService().importBuiltin(builtinId)
      if (result.success) {
        await loadSkills()
        await loadBuiltinCatalog()
      }
      return result
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  async function reimportSkill(id: string): Promise<{ success: boolean; error?: string }> {
    try {
      const result = await useSkillService().reimport(id)
      if (result.success) {
        await loadSkills()
        await loadBuiltinCatalog()
      }
      return result
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }

  return {
    skills,
    builtinCatalog,
    isLoaded,
    getAvailableSkills,
    cloudCatalog,
    cloudLoading,
    cloudError,
    cloudCatalogWithStatus,
    loadSkills,
    loadBuiltinCatalog,
    fetchCloudCatalog,
    importFromCloud,
    isCloudItemImported,
    getSkillConfig,
    updateSkill,
    createSkill,
    deleteSkill,
    importSkill,
    reimportSkill,
  }
})
