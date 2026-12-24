<script setup lang="ts">
import { computed, provide, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SectionTabs } from '@/components/navigation'
import UserSelect from '@/components/common/UserSelect.vue'
import { CatchphraseTab, HotRepeatTab } from '@/components/analysis/quotes'
import { isFeatureSupported, type LocaleType } from '@/i18n'
import { useSessionStore } from '@/stores/session'
import { useDataService } from '@/services'
import type { TimeFilter } from '@openchatlab/shared-types'
import { RANKING_AVATAR_MAP_KEY, buildRankAvatarIndex, type RankAvatarIndex } from '@/utils/rankAvatars'
import { RANKING_LAYOUTS, RANKING_WIDTH_MODE_KEY, type RankingWidthMode } from '@/utils/rankingChartLayout'
import KeywordRankingTab from './KeywordRankingTab.vue'
import OverallRankingTab from './OverallRankingTab.vue'
import InteractionRankingTab from './InteractionRankingTab.vue'
import ProximityRankingTab from './ProximityRankingTab.vue'

type RankingTabId = 'overall' | 'interaction' | 'proximity' | 'hot-repeat' | 'catchphrase' | 'keyword'

const props = defineProps<{
  sessionId: string
  timeFilter?: TimeFilter
  visibleTabIds?: RankingTabId[]
}>()

const { t, locale } = useI18n()
const sessionStore = useSessionStore()

const activeSubTab = ref('overall')
const selectedMemberId = ref<number | null>(null)
const avatarIndex = shallowRef<RankAvatarIndex>({ byId: new Map(), byName: new Map() })

provide(RANKING_AVATAR_MAP_KEY, avatarIndex)

const widthMode = ref<RankingWidthMode>('standard')
provide(RANKING_WIDTH_MODE_KEY, widthMode)
const widthOptions = ['standard', 'wide', 'full'] as const
const contentWidth = computed(() => RANKING_LAYOUTS[widthMode.value].contentClass)

watch(
  [() => props.sessionId, () => sessionStore.getSessionDataVersion(props.sessionId)],
  async ([sessionId], _, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    avatarIndex.value = { byId: new Map(), byName: new Map() }
    if (!sessionId) return
    try {
      const members = await useDataService().getMembers(sessionId)
      if (!current) return
      avatarIndex.value = buildRankAvatarIndex(members)
    } catch (error) {
      console.error('Failed to load ranking avatars:', error)
    }
  },
  { immediate: true }
)

const supportsGroupRanking = computed(() => isFeatureSupported('groupRanking', locale.value as LocaleType))
const isTabVisible = (id: RankingTabId) => !props.visibleTabIds || props.visibleTabIds.includes(id)

const subTabs = computed(() => {
  const tabs =
    supportsGroupRanking.value && isTabVisible('overall')
      ? [{ id: 'overall', label: t('analysis.subTabs.ranking.overall'), icon: 'i-heroicons-trophy' }]
      : []

  return [
    ...tabs,
    { id: 'interaction', label: t('analysis.subTabs.ranking.interaction'), icon: 'i-heroicons-heart' },
    { id: 'proximity', label: t('analysis.subTabs.ranking.proximity'), icon: 'i-heroicons-user-group' },
    { id: 'hot-repeat', label: t('analysis.subTabs.quotes.hotRepeat'), icon: 'i-heroicons-sparkles' },
    {
      id: 'catchphrase',
      label: t('analysis.subTabs.quotes.catchphrase'),
      icon: 'i-heroicons-chat-bubble-bottom-center-text',
    },
    { id: 'keyword', label: t('analysis.subTabs.ranking.keyword'), icon: 'i-heroicons-magnifying-glass' },
  ].filter((tab) => isTabVisible(tab.id as RankingTabId))
})

// 榜单统计只接受时间范围；成员筛选仅用于口头禅。
const rankingTimeFilter = computed(() => ({
  startTs: props.timeFilter?.startTs,
  endTs: props.timeFilter?.endTs,
}))

const catchphraseTimeFilter = computed(() => ({
  ...rankingTimeFilter.value,
  memberId: selectedMemberId.value,
}))

watch(
  subTabs,
  (tabs) => {
    if (!tabs.some((tab) => tab.id === activeSubTab.value)) {
      activeSubTab.value = tabs[0]?.id ?? 'hot-repeat'
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="flex h-full flex-col">
    <SectionTabs v-model="activeSubTab" :items="subTabs" persist-key="groupRankingTab">
      <template #right>
        <div class="flex flex-wrap items-center justify-end gap-2 pb-1 pl-2">
          <UserSelect v-if="activeSubTab === 'catchphrase'" v-model="selectedMemberId" :session-id="props.sessionId" />
          <div
            role="group"
            :aria-label="t('views.charts.rankingWidth.label')"
            class="flex shrink-0 rounded-lg border border-gray-200 bg-white p-0.5 text-xs dark:border-gray-700 dark:bg-page-dark"
          >
            <button
              v-for="mode in widthOptions"
              :key="mode"
              type="button"
              :aria-pressed="widthMode === mode"
              class="rounded-md px-2 py-1 transition"
              :class="
                widthMode === mode
                  ? 'bg-pink-500 text-white shadow-sm'
                  : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800'
              "
              @click="widthMode = mode"
            >
              {{ t(`views.charts.rankingWidth.${mode}`) }}
            </button>
          </div>
        </div>
      </template>
    </SectionTabs>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <Transition name="fade" mode="out-in">
        <OverallRankingTab
          v-if="activeSubTab === 'overall'"
          :session-id="props.sessionId"
          :time-filter="rankingTimeFilter"
        />
        <InteractionRankingTab
          v-else-if="activeSubTab === 'interaction'"
          :class="contentWidth"
          :session-id="props.sessionId"
          :time-filter="rankingTimeFilter"
        />
        <ProximityRankingTab
          v-else-if="activeSubTab === 'proximity'"
          :class="widthMode === 'standard' ? 'max-w-[920px]' : contentWidth"
          :session-id="props.sessionId"
          :time-filter="rankingTimeFilter"
        />
        <div v-else-if="activeSubTab === 'keyword'" class="main-content mx-auto w-full p-6" :class="contentWidth">
          <KeywordRankingTab :session-id="props.sessionId" :time-filter="rankingTimeFilter" />
        </div>
        <HotRepeatTab
          v-else-if="activeSubTab === 'hot-repeat'"
          :class="contentWidth"
          :session-id="props.sessionId"
          :time-filter="rankingTimeFilter"
        />
        <CatchphraseTab
          v-else-if="activeSubTab === 'catchphrase'"
          :class="contentWidth"
          :session-id="props.sessionId"
          :time-filter="catchphraseTimeFilter"
        />
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
