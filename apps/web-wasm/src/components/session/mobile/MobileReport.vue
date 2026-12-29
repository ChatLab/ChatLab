<script setup lang="ts">
import { defineAsyncComponent, computed, ref, shallowRef, toRef, watch } from 'vue'
import type { AchievementResult } from '@openchatlab/core'
import { useI18n } from 'vue-i18n'
import { usePreferredReducedMotion } from '@vueuse/core'
import dayjs from 'dayjs'
import type { AnalysisSession } from '@/types/base'
import { LoadingDots } from '@/components/UI'
import { useToast } from '@/composables/useToast'
import { reportError } from '@/services/log-report'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import logo from '@/assets/images/logo.svg'
import ReportOpening from './ReportOpening.vue'
import ReportChapters from './annual/ReportChapters.vue'
import WrittenLines from './annual/WrittenLines.vue'
import PeakDay from './annual/PeakDay.vue'
import BusiestDays from './annual/BusiestDays.vue'
import NightLights from './annual/NightLights.vue'
import HourWaves from './annual/HourWaves.vue'
import MessageForms from './annual/MessageForms.vue'
import ExpressionPages from './annual/ExpressionPages.vue'
import ConversationEdges from './annual/ConversationEdges.vue'
import ExchangePages from './annual/ExchangePages.vue'
import SpeakingHabits from './annual/SpeakingHabits.vue'
import HistoryPages from './annual/HistoryPages.vue'
import WordPrint from './annual/WordPrint.vue'
import TopicTides from './annual/TopicTides.vue'
import MemoryScene from './annual/MemoryScene.vue'
import FirstDay from './annual/FirstDay.vue'
import Journey from './annual/Journey.vue'
import StorySky from './annual/StorySky.vue'
import { storyPlan } from './annual/storyPlan'
import { useStoryMotion } from './annual/useStoryMotion'
import { useAnnualReport } from './useAnnualReport'

const props = defineProps<{ session: AnalysisSession; visible: boolean }>()
const playing = defineModel<boolean>('playing', { required: true })
const year = defineModel<number>('year')
const { t, locale } = useI18n()
const { years, report, loading, failed, stage, retry } = useAnnualReport(props.session, year, toRef(props, 'visible'))
const closingLine = computed(() => {
  const today = dayjs()
  if (report.value && report.value.year < today.year()) return t('browser.report.yearEnded')
  return today.month() === 11 ? t('browser.report.yearEnding') : t('browser.report.yearSoFar')
})
const toast = useToast()
const motion = usePreferredReducedMotion()
const opening = computed(() => playing.value && motion.value !== 'reduce')
const replayId = ref(0)
const saving = ref(false)
const AchievementCollection = defineAsyncComponent(() => import('../achievements/AchievementCollection.vue'))
const MomentPages = defineAsyncComponent(() => import('./annual/MomentPages.vue'))
const emit = defineEmits<{ start: []; reveal: [] }>()
const isPrivate = computed(() => props.session.type === 'private')
const pair = computed(() => isPrivate.value && report.value?.voices.length === 2)
const compareOpenings = computed(() => pair.value && !!report.value?.voices.some((v) => v.openings))
const mutual = computed(() => pair.value && !!report.value?.mutualNights.some((days) => days.length))
const mornings = computed(() => pair.value && !!report.value?.mutualMornings.some((days) => days.length))
const chosenWord = ref('')
const habitRevealed = ref(false)
const annualAwards = shallowRef<AchievementResult>()
let groupAwards: typeof import('../achievements/collection').groupAwards
const pendingAwards = shallowRef<Promise<void>>()
const moments = computed(() => {
  const data = annualAwards.value?.moments
  return data && pair.value && report.value?.pair.every((p) => data.memberIds.includes(p.memberId)) ? data : undefined
})
const highlights = computed(() => {
  const data = annualAwards.value
  const recap = report.value
  if (!data || !recap) return
  const { stickers, shower, newYear } = moments.value ?? {}
  const awards = data.awards.filter((a) => {
    if (a.id === 'C103') return !calendarAward.value
    if (a.id === 'M022') return !greetingAward.value
    if (a.id === 'C015') return !thousandDay.value
    if (a.id === 'C056' || a.id === 'H032') return !newYear
    if (a.id === 'M016') return !stickers?.medal
    if (a.id === 'P065') return false
    if (a.id === 'P140') return a.person !== shower?.person
    if (habitRevealed.value && recap.habit?.kind === 'phrases' && a.person >= 0) {
      const side = recap.pair.findIndex((p) => p.memberId === moments.value?.memberIds[a.person])
      return recap.habit.items[side]?.award !== a.id
    }
    return true
  })
  return { ...data, groups: groupAwards(awards, recap.year) }
})
const badgePage = computed(() => (highlights.value?.groups.length ?? 0) >= 3)
const besidePoster = computed(
  () =>
    pair.value &&
    !badgePage.value &&
    (!highlights.value ||
      highlights.value.incomplete ||
      highlights.value.members.length !== 2 ||
      highlights.value.groups.length > 0)
)
const readThrough = ref('')
const compareCalendars = import.meta.env.DEV && new URLSearchParams(location.search).has('compareCalendars')
const scenes = computed(() => {
  const data = report.value
  if (!data) return []
  const pages = storyPlan(data, isPrivate.value, chosenWord.value, moments.value, readThrough.value)
  if (compareCalendars && pages.at(-1) === 'almanac' && !data.history?.terms) pages.splice(-1, 0, 'almanacA')
  if (badgePage.value) pages.push('achievements')
  pages.push('summary')
  return pages
})
const contentsOpen = ref(false)
const contentsList = ref<HTMLElement>()
const paused = computed(() => opening.value || contentsOpen.value)
const beforeMoments = (index: number) => pendingAwards.value && ['history', 'summary'].includes(scenes.value[index + 1])
const { story, page, outgoing, duration, reset, goTo, onWheel, onKey, onTouchStart, onTouchEnd } = useStoryMotion(
  scenes,
  paused,
  motion,
  () => {
    if (page.value === 0) emit('start')
    return beforeMoments(page.value) ? pendingAwards.value : undefined
  }
)
watch([year, () => props.visible, locale, opening], () => {
  contentsOpen.value = false
  reset()
})
const chapterTitles: Record<string, string> = {
  overview: 'calendar',
  habits: 'vocabulary.habits',
  stickers: 'moments.relay',
  sync: 'moments.timing',
  shower: 'moments.tomorrow',
  newYear: 'moments.turn',
  history: 'history.title',
  oldReply: 'history.reply',
}
function sceneLabel(scene: string) {
  if (scene === 'achievements') return t('browser.achievements.title')
  if (scene === 'summary' && !isPrivate.value) return t('browser.report.chapters.poster')
  if (scene === 'almanac' && report.value?.history?.terms) return t('browser.report.history.terms')
  if (compareCalendars && (scene === 'almanac' || scene === 'almanacA'))
    return t('browser.report.chapters.almanac') + (scene === 'almanacA' ? ' A' : ' B')
  if (scene === 'night' && !mutual.value && !mornings.value) return t('browser.report.chapters.late')
  if (scene === 'voices' && !report.value?.segments && !compareOpenings.value)
    return t('browser.report.chapters.speakers')
  if (scene === 'ticket' && report.value?.week) return t('browser.report.chapters.week')
  return t('browser.report.' + (chapterTitles[scene] ?? 'chapters.' + scene))
}
function jumpTo(scene: string) {
  const index = scenes.value.indexOf(scene)
  if (index < 1 || pendingAwards.value) return
  contentsOpen.value = false
  void goTo(index)
}
watch(
  contentsList,
  (list) => {
    const current = list?.querySelector<HTMLElement>('[aria-current="page"]') ?? list?.querySelector('button')
    current?.focus({ preventScroll: true })
    current?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' }
)
const displayed = computed(() => (opening.value ? ['cover'] : scenes.value))
const active = computed(() => scenes.value[page.value])
const inView = (index: number) => index === page.value || index === outgoing.value
const focus = ref(-1)
// A late result must not remove a medal from highlights if the calendar has already passed.
const calendarAward = ref(false)
const greetingAward = ref(false)
watch([active, annualAwards], ([scene, result]) => {
  if (scene === 'cover' || !result) {
    calendarAward.value = greetingAward.value = false
    return
  }
  const both = report.value?.bothGreetings
  if (scene === 'night' && both)
    greetingAward.value = result.awards.some((a) => a.id === 'M022' && a.day === Date.parse(both) / 86400000)
  const highlight = report.value?.highlight
  if (scene !== 'overview' || highlight?.kind !== 'month') return
  const end = Date.parse(highlight.end) / 86400000
  calendarAward.value = result.awards.some((a) => a.id === 'C103' && a.day === end)
})
const thousandDay = computed(() => {
  const data = report.value
  if (!data?.history?.verifyThousand || annualAwards.value?.incomplete) return ''
  const hit = annualAwards.value?.awards.find((a) => a.id === 'C015')
  const date = hit && new Date(hit.day * 86400000).toISOString().slice(0, 10)
  return date?.startsWith(data.year + '-') ? date : ''
})
// The contents on the cover needs the same final page order as the report.
const reading = computed(() => props.visible && (page.value > 0 || contentsOpen.value))
watch([report, reading], ([data, active], [previous], cleanup) => {
  if (previous !== data) annualAwards.value = undefined
  if (!active || !data || !pair.value || annualAwards.value) return
  const controller = new AbortController()
  cleanup(() => {
    controller.abort()
    pendingAwards.value = undefined
  })
  pendingAwards.value = Promise.all([
    useBrowserRuntimeRpc().request(
      'analysis.privateAchievements',
      { sessionId: props.session.id, year: data.year },
      { signal: controller.signal }
    ),
    import('../achievements/collection'),
  ])
    .then(([result, collection]) => {
      if (controller.signal.aborted) return
      groupAwards = collection.groupAwards
      readThrough.value = scenes.value[Math.max(page.value, outgoing.value)]
      annualAwards.value = result
    })
    .catch((error) => {
      if (!controller.signal.aborted)
        reportError('Failed to load annual achievements', error instanceof Error ? error.stack : undefined)
    })
    .finally(() => {
      if (!controller.signal.aborted) pendingAwards.value = undefined
    })
})
watch(page, () => {
  if (page.value === 0) {
    readThrough.value = ''
    chosenWord.value = ''
    habitRevealed.value = false
  }
  const result = annualAwards.value
  if (!besidePoster.value && result?.members.length === 2 && (!result.incomplete || result.gaps)) revealCollection()
  focus.value = -1
})
function revealCollection() {
  if (props.visible && !document.hidden && scenes.value[page.value] === 'summary') emit('reveal')
}
const rightSpeakerId = computed(() => props.session.ownerId || report.value?.mostActiveMemberId)
const format = (value: number) => value.toLocaleString(locale.value)
const hour = (value: number) => String(value % 24).padStart(2, '0') + ':00'
const dates = computed(() => {
  if (!report.value) return ''
  const { first, last } = report.value
  return first.replaceAll('-', '.') + (first === last ? '' : ' — ' + last.slice(5).replace('-', '.'))
})
const title = computed(() => {
  const peak = report.value?.peakHour.hour ?? 0
  return t(
    'browser.report.' + (peak < 5 || peak >= 22 ? 'owl' : peak < 12 ? 'early' : peak < 18 ? 'daytime' : 'sunset')
  )
})
const posterMonths = computed(() => {
  const data = report.value
  if (!data) return []
  const months = data.months.filter((m) => m.count)
  return months
    .map((m, i) => {
      const p = months.length === 1 ? 0.5 : i / (months.length - 1)
      const size = 0.46 + 0.52 * Math.sqrt(m.count / data.peakMonth.count)
      return {
        month: m.month,
        color: ['#5484e7', '#ef6392', '#10acaa', '#ed8536', '#5484e7'][Math.floor((m.month + 1) / 3)],
        pose: `translate(${58 + p * 284} ${103 + Math.cos(p * Math.PI * 1.6) * 41}) rotate(${p * 44 - 26}) scale(${size})`,
      }
    })
    .reverse()
})
const summary = computed<[string, number][]>(() => {
  const data = report.value
  if (!data) return []
  const days: [string, number] = [t('analysis.overview.identity.activeDays'), data.activeDays]
  const total: [string, number] = [t('analysis.overview.identity.totalMessages'), data.total]
  const details: [string, number][] = [
    [t('analysis.overview.identity.totalCharacters'), data.characters],
    data.images
      ? [t('analysis.overview.statCards.imageMessages'), data.images]
      : [t('analysis.overview.identity.dailyAvgMessages'), Math.round(data.total / data.activeDays)],
  ]
  return isPrivate.value ? [days, ...details, total] : [days, total, ...details]
})

function replay() {
  reset()
  if (motion.value !== 'reduce') {
    replayId.value++
    playing.value = true
  }
}
watch(motion, () => {
  playing.value = false
})

async function savePoster() {
  const poster = story.value?.querySelector<HTMLElement>('.poster')
  if (!poster || saving.value) return
  saving.value = true
  try {
    for (const animation of poster.getAnimations({ subtree: true })) animation.finish()
    const { captureAsImageData } = await import('@/utils/snapCapture')
    const link = document.createElement('a')
    link.download = 'ChatLab-' + year.value + '.png'
    link.href = await captureAsImageData(poster, { minScale: 3, fullContent: false })
    link.click()
  } catch (error) {
    reportError('Failed to save the annual report', error instanceof Error ? error.stack : undefined)
    toast.fail(t('common.saveFailed'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="visible" class="annual">
    <article
      v-if="report"
      :key="replayId"
      ref="story"
      class="story"
      :aria-label="t('browser.report.title')"
      :class="{ moving: outgoing >= 0 }"
      @touchstart.passive="onTouchStart"
      @touchend.passive="onTouchEnd"
      @wheel="onWheel"
      @keydown="onKey"
    >
      <section
        v-for="(scene, index) in displayed"
        v-show="scene === 'cover' || inView(index)"
        :key="scene"
        :inert="active !== scene"
        :class="[
          scene,
          {
            private: isPrivate,
            active: active === scene,
            leaving: outgoing === index,
            folded: scene === 'almanacA' || (scene === 'almanac' && !report.history?.terms),
          },
        ]"
        tabindex="-1"
      >
        <ReportOpening
          v-if="scene === 'cover'"
          :key="motion"
          v-slot="{ joined }"
          :autoplay="opening"
          :session-id="session.id"
          :platform="session.platform"
          :right-speaker-id="rightSpeakerId"
          :months="report.months"
          :range="report.timeFilter"
          @finish="playing = false"
        >
          <div class="front" :class="{ joined }" :inert="opening">
            <h1>
              <span v-if="joined" class="lead" aria-hidden="true">{{ t('browser.report.chatting') }}</span>
              <span class="year">{{ report.year }}</span>
              <span v-if="joined" class="closing" aria-hidden="true">{{ closingLine }}</span>
              <span class="cover-title">{{ t('browser.report.cover') }}</span>
            </h1>
            <div class="dates">
              {{ dates }}
              <template v-if="years.length > 1">
                <UIcon name="i-heroicons-chevron-down" class="size-4" />
                <select v-model="year" :aria-label="t('common.timeSelect.mode.year')" @change="replay">
                  <option v-for="y in years" :key="y" :value="y">
                    {{ t('common.timeSelect.year.label', { year: y }) }}
                  </option>
                </select>
              </template>
            </div>
            <div class="actions">
              <button class="primary" type="button" @click="goTo(1)">
                {{ t('browser.report.start') }}
                <svg viewBox="0 0 40 40" fill="none" stroke="currentColor" aria-hidden="true">
                  <path d="M9 20H31M23 12l8 8-8 8" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />
                </svg>
              </button>
            </div>
          </div>
        </ReportOpening>

        <template v-else-if="scene === 'meeting'">
          <FirstDay
            v-if="inView(index)"
            :report="report"
            :session-id="session.id"
            :right-speaker-id="rightSpeakerId"
            :folding="outgoing === index && scenes[page] === 'overview'"
          />
        </template>
        <template v-else-if="['seasons', 'hush', 'talk'].includes(scene)">
          <Journey
            v-if="inView(index)"
            :report="report"
            :scene="scene"
            :session-id="session.id"
            :right-speaker-id="rightSpeakerId"
            :active="active === scene"
            @select="focus = $event"
          />
        </template>
        <template v-else-if="isPrivate && scene === 'topics'">
          <TopicTides v-if="inView(index)" :report="report" />
        </template>
        <template v-else-if="isPrivate && scene === 'night'">
          <NightLights v-if="inView(index)" :report="report" :greeting-award="greetingAward" @select="focus = $event" />
        </template>
        <template v-else-if="isPrivate && scene === 'ticket'">
          <BusiestDays v-if="inView(index)" :report="report" />
        </template>
        <template v-else-if="scene === 'night' || scene === 'ticket' || scene === 'topics'">
          <MemoryScene v-if="inView(index)" :report="report" :scene="scene" @select="focus = $event" />
        </template>
        <div v-else-if="scene !== 'summary'" class="chapter-body">
          <template v-if="isPrivate && scene === 'words'">
            <WordPrint v-if="inView(index)" v-model:chosen-word="chosenWord" :report="report" />
          </template>
          <template v-else-if="scene === 'achievements'">
            <AchievementCollection
              v-if="inView(index)"
              :key="report.year"
              :session-id="session.id"
              :year="report.year"
              :annual-data="highlights"
            />
          </template>
          <template v-else-if="['stickers', 'shower', 'sync', 'newYear'].includes(scene) && moments">
            <MomentPages v-if="inView(index)" :scene="scene" :report="report" :moments="moments" />
          </template>
          <template v-else-if="['history', 'oldReply', 'almanac', 'almanacA'].includes(scene) && report.history">
            <HistoryPages
              v-if="inView(index)"
              :report="report"
              :history="report.history"
              :scene="scene"
              :session-id="session.id"
              :right-speaker-id="rightSpeakerId"
              :thousand-day="thousandDay"
            />
          </template>
          <template v-else-if="scene === 'habits' && report.habit">
            <SpeakingHabits
              v-if="inView(index)"
              :habit="report.habit"
              :report="report"
              :session-id="session.id"
              :active="active === scene"
              @reveal="habitRevealed = true"
            />
          </template>
          <template v-else-if="scene === 'voices' && isPrivate && report.pair.length === 2">
            <ConversationEdges v-if="inView(index)" :report="report" />
          </template>
          <template v-else-if="scene === 'replies'">
            <ExchangePages v-if="inView(index)" :report="report" />
          </template>
          <template v-else-if="scene === 'letters'"><WrittenLines v-if="inView(index)" :report="report" /></template>
          <template v-else-if="scene === 'media' && report.media">
            <MessageForms v-if="inView(index)" :report="report" :media="report.media" />
          </template>
          <template v-else-if="isPrivate && scene === 'peak'">
            <PeakDay
              v-if="inView(index)"
              :report="report"
              :session-id="session.id"
              :right-speaker-id="rightSpeakerId"
            />
          </template>
          <template v-else-if="isPrivate && scene === 'rhythm'">
            <HourWaves v-if="inView(index)" :report="report" />
          </template>
          <template v-else-if="scene === 'emoji'">
            <ExpressionPages v-if="inView(index)" :report="report" />
          </template>
          <ReportChapters
            v-else-if="inView(index)"
            v-model:chosen-word="chosenWord"
            :report="report"
            :session-id="session.id"
            :name="session.name"
            :right-speaker-id="rightSpeakerId"
            :is-private="isPrivate"
            :calendar-award="calendarAward"
            :scene="scene"
          />
        </div>
        <template v-else>
          <div v-if="inView(index)" class="poster" :class="{ receipt: isPrivate, short: besidePoster }">
            <div class="brand">
              <img :src="logo" alt="" />
              ChatLab
              <span>{{ report.year }} · {{ t('browser.report.cover') }}</span>
            </div>
            <h2 :class="isPrivate ? 'truncate' : 'line-clamp-2'">{{ session.name }}</h2>
            <p>{{ dates }}</p>
            <svg class="artwork" viewBox="-25 -20 450 260" aria-hidden="true">
              <g v-for="item in posterMonths" :key="item.month" :transform="item.pose">
                <path
                  d="M-75 0C-75-39-43-65 0-65S75-39 75 0 43 65 0 65Q-14 65-26 62L-67 70L-57 42Q-75 26-75 0Z"
                  :fill="item.color"
                  stroke="#fff9ed"
                  stroke-width="2.5"
                />
                <ellipse v-for="x in [-19, 19]" :key="x" :cx="x" rx="9" ry="14" fill="#fff9ed" />
              </g>
            </svg>
            <small>{{ t(isPrivate ? 'browser.report.receipt.legend' : 'browser.report.monthBubbles') }}</small>
            <dl>
              <div v-for="[label, value] in summary" :key="label">
                <dt>{{ label }}</dt>
                <dd>{{ format(value) }}</dd>
              </div>
            </dl>
            <p v-if="report.tenThousand" class="stamp">
              {{
                t('browser.report.receipt.stamp', {
                  date: dayjs(report.tenThousand)
                    .toDate()
                    .toLocaleDateString(report.language, { month: 'short', day: 'numeric' }),
                  count: format(10000),
                })
              }}
            </p>
            <div class="signature">
              <b v-if="report.voices.length > 1">{{ title }}</b>
              <small>
                {{
                  t('browser.analysis.busiestHour', {
                    start: hour(report.peakHour.hour),
                    end: hour(report.peakHour.hour + 1),
                  })
                }}
              </small>
            </div>
          </div>
          <AchievementCollection
            v-if="inView(index) && besidePoster"
            compact
            :session-id="session.id"
            :year="report.year"
            :annual-data="highlights"
            @ready="revealCollection"
          />
          <div class="actions">
            <button type="button" class="primary" :disabled="saving" @click="savePoster">
              <UIcon name="i-heroicons-arrow-down-tray" class="size-5" />
              {{ saving ? t('common.generating') : t('browser.report.save') }}
            </button>
            <div class="replay-actions">
              <button type="button" class="replay" @click="goTo(index - 1)">
                <UIcon name="i-heroicons-chevron-up" />
                {{ t('common.back') }}
              </button>
              <button type="button" class="replay" @click="replay">
                <UIcon name="i-heroicons-arrow-path" />
                {{ t('browser.report.replay') }}
              </button>
            </div>
          </div>
        </template>
        <button
          v-if="!opening && active === scene"
          class="contents-trigger"
          type="button"
          aria-haspopup="dialog"
          :title="t('browser.report.contents')"
          @click="contentsOpen = true"
        >
          <span>
            <UIcon name="i-heroicons-list-bullet" class="size-4" />
            {{ t('browser.report.contents') }}
          </span>
          <small v-if="page > 0">{{ page }} / {{ pendingAwards ? '…' : scenes.length - 1 }}</small>
        </button>
        <nav v-if="index > 0 && index < scenes.length - 1">
          <button class="prev" type="button" :aria-label="t('common.back')" @click="goTo(index - 1)">
            <UIcon name="i-heroicons-chevron-up" class="size-4" />
          </button>
          <button type="button" class="next" @click="goTo(index + 1)">
            <span v-if="beforeMoments(index)">{{ t('common.loading') }}</span>
            <span v-else-if="scenes[index + 1] === 'words' && report.dictionary" class="truncate">
              {{ t('browser.report.vocabulary.sharedLink') }}
            </span>
            <span v-else-if="scenes[index + 1] === 'voices' && report.segments" class="truncate">
              {{ t('browser.report.exchangeStats.ends') }}
            </span>
            <span v-else-if="scenes[index + 1] === 'voices' && !compareOpenings" class="truncate">
              {{ t('browser.report.talkers') }}
            </span>
            <span v-else-if="scenes[index + 1] === 'night' && (mornings || mutual)" class="truncate">
              {{ t('browser.report.exchangeStats.greetingLink') }}
            </span>
            <span v-else-if="scenes[index + 1] === 'ticket' && report.week" class="truncate">
              {{ t('browser.report.highlights.weekLink') }}
            </span>
            <span v-else-if="scenes[index + 1] === 'peak' && isPrivate && report.peakDays.length > 1" class="truncate">
              {{ t('browser.report.highlights.tiedLink') }}
            </span>
            <span v-else-if="scene === 'almanacA' || scenes[index + 1] === 'almanacA'" class="truncate">
              {{ sceneLabel(scenes[index + 1]) }}
            </span>
            <span v-else class="truncate">{{ t('browser.report.links.' + scenes[index + 1]) }}</span>
            <UIcon name="i-heroicons-arrow-down" class="size-4 shrink-0" />
          </button>
        </nav>
      </section>
      <StorySky
        v-if="!opening && (page > 0 || outgoing > 0)"
        :scene="active"
        :is-private="isPrivate"
        :focus="focus"
        :duration="duration"
        :report="report"
      />
    </article>
    <div v-else class="flex h-full flex-col items-center justify-center gap-3 px-5 text-center" role="status">
      <div v-if="loading" class="pending">
        <LoadingDots />
        <strong>{{ t('browser.report.preparing') }}</strong>
        <span v-if="stage === 'jieba'">{{ t('browser.report.preparingJieba') }}</span>
        <span v-else-if="stage === 'topics'">{{ t('browser.report.preparingTopics') }}</span>
        <span v-else>{{ t('browser.analysis.runtimeNote') }}</span>
      </div>
      <template v-else-if="failed">
        {{ t('common.loadFailed') }}
        <UButton variant="soft" @click="retry++">{{ t('common.retry') }}</UButton>
      </template>
      <p v-else>{{ t('browser.analysis.noData') }}</p>
    </div>
    <UModal
      v-if="report && !opening"
      v-model:open="contentsOpen"
      :title="report.year + ' · ' + t('browser.report.contents')"
      :ui="{
        header: 'min-h-12 px-5 py-3 sm:py-3',
        body: 'min-h-0 overflow-y-auto overscroll-contain px-3 py-2 sm:px-3 sm:py-2',
        overlay: 'z-50 light',
        content: 'z-50 light scheme-only-light max-w-sm max-h-[80dvh] rounded-3xl text-[#201e23] bg-[#fffbf6]',
        title: 'text-[#594d49] text-sm font-semibold',
      }"
    >
      <template #body>
        <div v-if="pendingAwards" class="pending py-6 text-sm" role="status">
          <LoadingDots />
          {{ t('browser.report.preparing') }}
        </div>
        <div v-else ref="contentsList" class="chapter-list">
          <button
            v-for="(name, i) in scenes.slice(1)"
            :key="name"
            type="button"
            :aria-current="page === i + 1 ? 'page' : undefined"
            @click="jumpTo(name)"
          >
            <span>{{ String(i + 1).padStart(2, '0') }}</span>
            {{ sceneLabel(name) }}
          </button>
        </div>
      </template>
    </UModal>
  </div>
</template>

<style scoped>
.annual {
  --ink: light-dark(#202138, #fff6fc);
  --muted: light-dark(#66667d, #c4bbd0);
  --paper: light-dark(#fff, #342b3b);
  --base: light-dark(#faf9fc, #1c1925);
  --accent: light-dark(#ed2a78, #ff85bb);
  --rose: light-dark(#ffe2ed, #452238);
  --lavender: light-dark(#ece8ff, #282445);
  --shadow: light-dark(#36133d10, #120c2059);
  --top: calc(64px + env(safe-area-inset-top));
  --bottom: calc(64px + env(safe-area-inset-bottom));
  position: absolute;
  inset: 0;
  container-type: size;
  color: var(--ink);
  font:
    400 16px/1.5 'PingFang SC',
    system-ui,
    sans-serif;
}
.pending {
  display: grid;
  justify-items: center;
  gap: 8px;
}
.pending strong {
  margin-top: 12px;
  font-size: 20px;
}
.pending span {
  font-size: 14px;
  color: var(--muted);
}
.story {
  --index-width: 64px;
  --serif: 'Iowan Old Style', 'Songti SC', 'STSong', 'Noto Serif CJK SC', serif;
  --u: min(1cqw, 0.54cqh, 5px);
  --headline: clamp(20px, 6.65 * var(--u), 34px);
  --figure: clamp(37px, 13 * var(--u), 65px);
  --note: clamp(13px, 3.8 * var(--u), 17px);
  --measure: min(86cqw, max(280px, 94 * var(--u)));
  --red: #e63919;
  position: relative;
  height: 100%;
  overflow: hidden;
  scrollbar-width: none;
  overscroll-behavior-y: contain;
  text-align: center;
}
.story::-webkit-scrollbar {
  display: none;
}
section {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  flex-direction: column;
  justify-content: center;
  min-height: 100%;
  padding: var(--top) 6.5cqw var(--bottom);
  overflow: hidden;
  overflow-wrap: anywhere;
}
.annual {
  background:
    radial-gradient(ellipse 90% 53% at 8% 33%, var(--rose), transparent),
    radial-gradient(ellipse 75% 55% at 93% 76%, var(--lavender), transparent) var(--base);
}
section:focus {
  outline: none;
}
.actions {
  display: flex;
  flex-direction: column;
  align-items: center;
}
h1,
h2 {
  font-size: clamp(21px, 6.6 * var(--u), 32px);
  font-weight: 650;
  letter-spacing: -0.035em;
  line-height: 1.35;
  text-wrap: balance;
}
section:not(.active, .leaving) {
  visibility: hidden;
}
.cover:not(.active) {
  --drift-state: paused;
}
.front {
  --line-color: color-mix(in srgb, var(--ink) 90%, var(--last-season));
  --arrive: 0.7s cubic-bezier(0.2, 0.68, 0.18, 1) backwards;
  position: absolute;
  inset: 0;
  margin: auto;
  width: min(100%, 530px);
  height: min(100% - var(--top), 208 * var(--u));
  color: var(--ink);
}
.front h1 {
  position: absolute;
  inset: 0;
  font-family: var(--serif);
}
.front h1 > span,
.dates,
.front .actions {
  position: absolute;
  inset-inline: 0;
  margin-inline: auto;
  translate: 0 -50%;
}
.lead,
.closing {
  width: 75%;
  color: var(--line-color);
  font-size: max(15px, 6.4 * var(--u));
  line-height: 1.4;
  letter-spacing: 0.09em;
  font-weight: 550;
  animation:
    line-in var(--arrive) calc(var(--cover-delay) + var(--at)),
    line-out 0.5s calc(var(--cover-delay) + 2.15s) ease-in forwards;
}
.lead {
  --at: -0.16s;
  top: 23.5%;
  text-align: left;
}
.closing {
  --at: 0.7s;
  top: 51%;
  text-align: right;
}
.year {
  top: 35%;
  width: max-content;
  padding-right: 0.077em;
  font:
    700 calc(35.4 * var(--u))/1 'Avenir Next',
    system-ui,
    sans-serif;
  letter-spacing: -0.071em;
  color: color-mix(in oklab, var(--last-season) 42%, var(--ink));
  background:
    linear-gradient(112deg, transparent 41%, #ffffff4a 50%, transparent 59%) 0 center / 265% 100%,
    radial-gradient(ellipse 64% 86% at 22% 100%, light-dark(#f3bfcf88, #ffdbd69c), transparent 84%),
    radial-gradient(ellipse 64% 77% at 80% 0%, light-dark(#abd2f58e, #cbe6ffc2), transparent 88%),
    linear-gradient(
      147deg,
      color-mix(in srgb, currentColor 69%, transparent) 6%,
      color-mix(in srgb, currentColor 55%, transparent) 36%,
      color-mix(in srgb, currentColor 34%, transparent) 68%,
      color-mix(in srgb, currentColor 40%, transparent) 93%
    );
  background-clip: text;
  -webkit-text-fill-color: transparent;
  -webkit-text-stroke: 0.55px #ffffff91;
}
.joined .year {
  animation:
    year-in 1.1s calc(var(--cover-delay) - 0.13s) cubic-bezier(0.19, 0.72, 0.22, 1) backwards,
    year-shine 1.68s calc(var(--cover-delay) + 0.71s) ease-in-out backwards,
    year-lift 1.08s calc(var(--cover-delay) + 2.05s) cubic-bezier(0.46, 0.05, 0.22, 1) backwards;
}
.joined .year::after,
.front .primary::before {
  content: '';
  position: absolute;
  aspect-ratio: 1;
  clip-path: polygon(50% 0, 59% 41%, 100% 50%, 59% 59%, 50% 100%, 41% 59%, 0 50%, 41% 41%);
}
.joined .year::after {
  top: 0.18em;
  right: 0.018em;
  width: 0.16em;
  background: white;
  animation: glint 1.24s calc(var(--cover-delay) + 1.08s) ease-in-out both;
}
.cover-title {
  top: 49.45%;
  padding-left: 0.07em;
  letter-spacing: 0.07em;
  font-size: max(18px, 7.75 * var(--u));
}
.dates {
  top: 55.5%;
  display: flex;
  align-items: center;
  gap: 5px;
  width: max-content;
  min-height: 44px;
  letter-spacing: 0.06em;
  font-size: max(12px, 3.45 * var(--u));
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--line-color) 76%, transparent);
}
.dates select {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}
.dates:focus-within {
  outline: 2px solid var(--line-color);
  outline-offset: 3px;
}
.front .actions {
  top: 76.6%;
  width: max-content;
}
.joined .cover-title {
  animation: line-in var(--arrive) calc(var(--cover-delay) + 2.62s);
}
.joined .dates {
  animation: line-in var(--arrive) calc(var(--cover-delay) + 2.84s);
}
.joined .actions {
  animation: line-in var(--arrive) calc(var(--cover-delay) + 3.06s);
}
.primary,
.next,
.replay {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  gap: 8px;
}
.primary {
  transition: transform 0.2s;
}
.front .primary {
  position: relative;
  min-height: 62px;
  padding: 0 9px 0 35px;
  gap: 26px;
  font: 600 clamp(16px, 4.85 * var(--u), 21px)/1 var(--serif);
  letter-spacing: 0.14em;
  border-radius: 40px;
  border: 1px solid light-dark(#ffffffef, #ffffff66);
  background:
    radial-gradient(ellipse 60% 90% at 90% 0%, color-mix(in srgb, var(--last-season) 20%, transparent), transparent),
    radial-gradient(ellipse 70% 100% at 15% 110%, #d79de637, transparent),
    linear-gradient(115deg, light-dark(#ffffffed, #ffffff30), light-dark(#ffffff8f, #ffffff0a));
  box-shadow:
    0 10px 32px -6px color-mix(in srgb, var(--last-season) 25%, transparent),
    inset 0 1px 6px light-dark(#fff, #fff3);
  cursor: pointer;
}
.front .primary::before {
  top: 0;
  left: 25%;
  translate: -50% -50%;
  width: 16px;
  background: light-dark(color-mix(in srgb, var(--last-season) 56%, white), white);
}
.front .primary svg {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  color: light-dark(white, #333450);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--ink) 72%, var(--last-season)),
    light-dark(#78749d, #cbd0ff)
  );
  box-shadow: 0 5px 12px #636ba92a;
}
.primary:active {
  transform: scale(0.96);
}
small,
.next,
.replay,
p {
  color: var(--muted);
}
small {
  font-size: 13px;
}
.contents-trigger,
nav {
  position: absolute;
  bottom: calc(8px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  z-index: 1;
  font:
    600 14px/1.4 system-ui,
    sans-serif;
  transition: opacity 0.25s;
}
.contents-trigger {
  left: max(2cqw, env(safe-area-inset-left));
  width: var(--index-width);
  min-height: 44px;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  border-radius: 12px;
  color: inherit;
  cursor: pointer;
  font-size: 13px;
}
.contents-trigger span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.contents-trigger:hover {
  background: color-mix(in srgb, currentColor 7%, transparent);
}
nav {
  gap: 4px;
  max-width: min(460px, 94cqw - var(--index-width));
  left: calc(max(2cqw, env(safe-area-inset-left)) + var(--index-width));
  right: calc(max(2cqw, env(safe-area-inset-right)) + var(--index-width));
  width: fit-content;
  margin-inline: auto;
}
.moving .contents-trigger,
.moving nav {
  opacity: 0;
}
.chapter-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding-block: 4px;
}
.chapter-list button {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 46px;
  padding: 7px 10px;
  border-radius: 12px;
  text-align: left;
  font-size: 14px;
  line-height: 1.35;
  font-weight: 580;
  cursor: pointer;
}
.chapter-list button span {
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #896758;
}
.chapter-list button:hover {
  background: #f3ebe4;
}
.chapter-list button[aria-current='page'] {
  color: white;
  background: #282535;
}
.chapter-list button[aria-current='page'] span {
  color: #ffb89c;
}
.chapter-list button:focus-visible {
  outline: 2px solid #bd4220;
  outline-offset: -1px;
}
.moving section {
  pointer-events: none;
}
.prev,
.next {
  color: inherit;
  cursor: pointer;
  min-height: 44px;
  padding: 0 10px;
}
.next .truncate {
  white-space: normal;
  text-wrap: balance;
  line-height: 1.25;
}
.prev {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
}
.next {
  min-width: 0;
}
@container (width < 370px) {
  .story {
    --index-width: 56px;
  }
  .contents-trigger {
    font-size: 12px;
  }
  nav {
    font-size: 12px;
    gap: 0;
  }
  .next {
    padding-inline: 5px;
  }
  .prev {
    width: 36px;
  }
}
.contents-trigger small {
  font-size: 11px;
  letter-spacing: 0.07em;
  color: inherit;
  opacity: 0.72;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
section {
  z-index: 1;
}
section:not(.cover) {
  color: #fffaf2;
  --muted: #d6d5e8;
  --accent: #ffdc9e;
  font-size: clamp(13px, 4 * var(--u), 19px);
}
section.peak.private {
  color: #390e0a;
  --accent: #711b0a;
  --muted: #682410;
}
section.rhythm.private {
  color: #111014;
  --muted: #403631;
  --accent: #c12000;
}
section.voices.private {
  color: #150e0a;
  --muted: #503b2f;
  --accent: #b43400;
}
section.habits {
  color: #0e2176;
  --muted: #242666;
  --accent: #09279b;
}
section.words.private {
  color: #23153d;
  --muted: #4d3445;
  --accent: #bc230e;
}
section.topics.private {
  color: #062d29;
  --muted: #244343;
}
section.meeting {
  color: #1f1f22;
  --muted: #57544c;
  --accent: #393831;
}
section:is(
  .overview,
  .seasons,
  .words,
  .voices,
  .weekend,
  .ticket,
  .peak,
  .stickers,
  .oldReply,
  .achievements,
  .summary
) {
  color: #201e23;
  --muted: #595350;
  --accent: var(--red);
}
section:is(.voices, .words, .wordTrail, .habits, .weekend, .emoji, .almanac:not(.folded), .sync, .shower) {
  color: #201e23;
  --accent: #4435c4;
  --muted: #494962;
}
section:is(.night, .hush, .rhythm, .talk, .topics, .newYear, .folded) {
  --accent: #ffda83;
  --muted: #d7d9fb;
}
section:is(.meeting, .seasons, .talk, .hush, .topics, .night, .ticket) {
  padding: 0;
}
section.history .chapter-body {
  padding-inline: 4cqw;
}
.chapter-body {
  position: absolute;
  inset: calc(var(--top) - 10px) 0 calc(var(--bottom) - 10px);
  padding-inline: 7cqw;
  display: flex;
  justify-content: center;
  align-items: safe center;
  overflow: auto;
  scrollbar-width: none;
}
.emoji .chapter-body,
.media .chapter-body {
  inset: 0;
  padding-block: calc(var(--top) - 10px) calc(var(--bottom) - 10px);
}
.folded .chapter-body {
  inset: 0;
  padding: 0;
}
.achievements :deep(.highlights) {
  --paper: #fffdf5;
  --muted: #574a45;
  --accent: #bf381d;
  --tint: #ffebca;
  width: var(--measure);
  text-align: left;
}
.achievements :deep(.kicker) {
  font-weight: 700;
}
.achievements :deep(.highlights h2) {
  font-size: var(--headline);
  margin: 0.3em 0 3cqh;
  line-height: 1.25;
}
.achievements :deep(.highlights .cards) {
  gap: 1.25cqh;
}
.achievements :deep(.highlights .award) {
  border-radius: 4px 20px 20px 20px;
  border: 0;
  padding: clamp(9px, 1.7cqh, 18px) 4%;
  box-shadow: 0 7px 16px #69330908;
}
.achievements :deep(.award:nth-child(even)) {
  border-radius: 20px 4px 20px 20px;
}
.achievements :deep(.award:first-child) {
  --paper: #31264f;
  --muted: #ece4ff;
  --tint: #453267;
  color: white;
}
.achievements :deep(.award:is(:hover, :focus-visible)) {
  background: var(--tint);
}
.achievements :deep(.award strong) {
  font-weight: 750;
}
.achievements :deep(.highlights .hint) {
  text-align: center;
  font-size: var(--note);
}
.summary {
  padding: var(--top) 5cqw calc(10px + env(safe-area-inset-bottom));
  justify-content: safe center;
  overflow: auto;
  scrollbar-width: none;
}
.poster {
  flex: none;
  width: min(100%, max(280px, 94 * var(--u)));
  border-radius: 18px;
  padding: calc(5.5 * var(--u));
  text-align: left;
  background:
    radial-gradient(ellipse 70% 36% at 100% 22%, #e5e6ff, transparent),
    radial-gradient(ellipse 84% 36% at 0 52%, #ffe1be, transparent), #fffaf1;
  color: #211f29;
  font-size: var(--note);
  box-shadow: 0 12px 42px #4b221515;
}
.brand,
.signature {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
}
.brand {
  font: 800 1em/1.25 system-ui;
}
.brand img {
  width: 1.45em;
}
.brand span {
  margin-left: auto;
  font-size: 0.86em;
  font-weight: 600;
  text-align: right;
}
.poster h2 {
  margin-top: 0.76em;
  font:
    750 1.85em/1.18 system-ui,
    sans-serif;
  letter-spacing: -0.04em;
  text-wrap: pretty;
}
.receipt h2 {
  white-space: nowrap;
}
.poster p,
.poster small {
  color: #544e52;
  font-size: 0.9em;
}
.poster p {
  margin-top: 0.25em;
}
.artwork {
  width: 100%;
  height: calc(43 * var(--u));
  display: block;
}
.signature small {
  text-align: right;
}
.poster > small {
  display: block;
  text-align: center;
}
dl {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.95em 1em;
  border-block: 1px solid #34212429;
  margin: 1.15em 0 0.9em;
  padding-block: 1.05em;
}
dt {
  font-size: 0.86em;
}
dd {
  font:
    800 1.86em/1.2 system-ui,
    sans-serif;
  letter-spacing: -0.045em;
}
.poster:not(.receipt) dl div:nth-child(-n + 2) dd {
  color: var(--red);
}
.signature b {
  flex: none;
  color: #493acd;
  font-weight: 750;
}
.receipt {
  border-radius: 14px 14px 5px 5px;
  font-variant-numeric: tabular-nums;
  background: radial-gradient(ellipse 87% 33% at 91% 9%, #e6e4ff, transparent), #fffaf1;
}
.receipt .brand {
  white-space: nowrap;
}
.receipt dl {
  display: flex;
  flex-direction: column;
  border-block: 1.5px dashed #544e5259;
  gap: 0.3em;
  padding-block: 0.8em;
}
.receipt dl div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5em;
}
.receipt dt {
  font-size: 1em;
}
.receipt dl dd {
  white-space: nowrap;
  font-size: 1.15em;
  letter-spacing: -0.025em;
  font-weight: 680;
  color: #211f29;
}
.receipt dl div:last-child {
  margin-top: 0.15em;
  font-weight: 750;
}
.receipt dl div:last-child dd {
  font-size: 2.18em;
  color: #c73319;
  font-weight: 830;
  line-height: 1.07;
}
.receipt p.stamp {
  width: fit-content;
  max-width: 100%;
  color: #bb321d;
  border: 2px solid;
  padding: 0.32em 0.72em;
  border-radius: 0.35em;
  margin: 0 auto 1em;
  grid-column: 1/-1;
  text-align: center;
  font-weight: 730;
  transform: rotate(-2deg);
}
.receipt.short .artwork {
  height: min(10cqh, 31cqw);
}
.receipt.short dl {
  margin-block: 0.55em;
  padding-block: 0.5em;
}
.receipt.short {
  padding-block: 0.9em;
}
.summary .actions {
  margin-top: 2.5cqh;
  gap: 0.25em;
}
.summary .primary {
  min-width: 186px;
  min-height: 52px;
  padding: 0 28px;
  border-radius: 40px;
  background: #262331;
  color: #fffaf1;
  cursor: pointer;
  font-weight: 650;
}
.replay-actions {
  display: flex;
  gap: 22px;
}
.replay {
  font-size: 14px;
  cursor: pointer;
}
@container (height < 900px) {
  .receipt:not(.short) .artwork {
    height: min(18cqh, 40cqw);
  }
  .receipt h2 {
    margin-top: 0.48em;
  }
}
@container (height < 740px) {
  .receipt h2 {
    font-size: 1.5em;
  }
  .receipt dl {
    padding-block: 0.4em;
    gap: 0.15em;
  }
  .receipt p.stamp {
    margin-bottom: 0.6em;
  }
  .receipt.short .artwork {
    height: 9cqh;
  }
  .poster {
    padding: 14px 18px;
  }
  .poster h2 {
    margin-top: 0.5em;
  }
  .artwork {
    height: calc(31 * var(--u));
  }
  dl {
    margin: 0.65em 0;
    padding-block: 0.6em;
    row-gap: 0.48em;
  }
  .summary .actions {
    gap: 0;
    margin-top: 10px;
  }
  .summary .primary {
    min-height: 44px;
  }
  .achievements :deep(.highlights .cards) {
    gap: 0.85cqh;
  }
  .achievements :deep(.highlights .award) {
    padding-block: 6px;
  }
}
@container (height < 660px) {
  .achievements :deep(.highlights .award:nth-child(n + 4)) {
    display: none;
  }
}
@container (height < 740px) and (width < 520px) {
  .summary:has(.receipt) .actions {
    flex-direction: row;
    align-self: stretch;
    justify-content: center;
    padding-left: var(--index-width);
    gap: 0.7em;
    font-size: 13px;
    margin-top: 0.4em;
  }
  .summary:has(.receipt) .contents-trigger {
    position: static;
    align-self: flex-start;
    flex: none;
    margin-top: -44px;
  }
  .summary:has(.receipt) .primary {
    min-width: 0;
    gap: 4px;
    padding-inline: 0.6em;
    white-space: nowrap;
  }
  .summary:has(.receipt) .replay-actions {
    gap: 0.6em;
  }
  .summary:has(.receipt) .replay {
    flex-direction: column;
    font-size: 12px;
    gap: 2px;
    white-space: nowrap;
  }
}
@container (height < 610px) {
  .receipt .signature {
    font-size: 0.94em;
  }
  .receipt:not(.short) .artwork {
    height: 14cqh;
  }
  .receipt .signature small {
    line-height: 1.2;
  }
  .summary:has(.short) {
    padding-block: calc(var(--top) - 6px) calc(env(safe-area-inset-bottom) + 3px);
  }
  .summary :deep(.compact) {
    margin-top: 0;
  }
  .summary :deep(.compact .cards) {
    gap: 0;
  }
  .summary :deep(.compact .award) {
    padding: 0.28em 0;
  }
  .summary :deep(.compact .fact) {
    line-height: 1.25;
  }
  .summary :deep(.compact .fact span) {
    max-width: 4em;
  }
  .receipt.short h2 {
    margin-top: 0.2em;
  }
  .receipt.short {
    padding-block: 9px;
  }
  .receipt.short .artwork {
    height: 7cqh;
  }
  .receipt.short dl {
    margin-block: 0.35em;
  }
  .poster {
    padding: 12px 16px;
  }
  .poster h2 {
    font-size: 1.6em;
  }
  .artwork {
    height: 26cqw;
    max-height: 15cqh;
  }
  .achievements :deep(.highlights h2) {
    margin-bottom: 1.5cqh;
  }
}
@container (height < 540px) and (width >= 520px) {
  .receipt dl {
    justify-content: center;
    gap: 0.3em;
  }
  .receipt dt {
    font-size: 0.92em;
    line-height: 1.2;
  }
  .receipt dl div {
    gap: 0.25em;
  }
  .receipt dl div:last-child dt {
    font-size: 0.9em;
  }
  .receipt dl div:last-child dd {
    font-size: 1.65em;
  }
  .receipt.short .artwork {
    height: 14cqh;
  }
  .receipt p.stamp {
    margin-top: 0.45em;
    margin-bottom: 0;
    padding-block: 0.18em;
    transform: rotate(-1deg);
  }
  .summary:has(.receipt) {
    display: grid;
    grid-template-columns: minmax(0, 510px) minmax(150px, 31cqw);
    column-gap: 2cqw;
    padding: calc(var(--top) - 5px) 3cqw calc(env(safe-area-inset-bottom) + 4px);
    align-content: safe center;
  }
  .summary .poster.receipt {
    grid-row: 1/3;
    width: 100%;
    padding: 0.65em 0.9em;
  }
  .summary .receipt .artwork {
    height: 14cqh;
  }
  .summary .receipt .signature {
    padding-top: 0.35em;
  }
  .summary:has(.receipt:not(.short)) .actions {
    grid-row: 1/3;
    grid-column: 2;
  }
  .summary:has(.receipt) .primary {
    min-width: 0;
    padding-inline: 10px;
  }
  .summary:has(.receipt) .replay-actions {
    gap: 8px;
  }
  .summary :deep(.compact .award) {
    gap: 0.4em;
  }
  .summary :deep(.compact .award .medal) {
    --medal-size: 24px;
  }
  .summary :deep(.compact .award > .shrink-0) {
    display: none;
  }
  .achievements :deep(.highlights .cards .award) {
    padding-block: 4px;
    gap: 6px;
  }
  .achievements :deep(.fact) {
    line-height: 1.24;
  }
  .achievements :deep(.fact span) {
    max-width: 4em;
  }
  .achievements :deep(.highlights .award:last-child:nth-child(3)) {
    grid-column: 1/-1;
  }
  .achievements :deep(.highlights) {
    width: 100%;
  }
  .achievements :deep(.highlights .cards) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .achievements :deep(.highlights .award) {
    padding: 6px 9px;
  }
  .achievements :deep(.kicker) {
    float: right;
  }
  .achievements :deep(.highlights h2) {
    margin-top: 0;
  }
  .achievements :deep(.highlights .hint) {
    margin-top: 1cqh;
  }
  .poster {
    display: grid;
    grid-template-columns: 46% 50%;
    column-gap: 4%;
    width: min(90cqw, 510px);
  }
  .brand,
  .signature {
    grid-column: 1/-1;
  }
  .poster > :is(h2, p, .artwork, small) {
    grid-column: 1;
  }
  .artwork {
    max-height: 20cqh;
  }
  .poster > small {
    font-size: 11px;
  }
  dl {
    grid-area: 2/2/6/3;
    align-content: center;
    gap: 1em 0.2em;
  }
  dd {
    font-size: 1.42em;
  }
  .signature {
    padding-top: 0.6em;
  }
}
@container (height < 500px) and (width >= 520px) {
  .summary {
    flex-direction: row;
    align-items: safe center;
    gap: 3cqw;
  }
  .poster {
    width: min(63cqw, 510px, 100% - 164px);
  }
  .summary .primary {
    min-width: 0;
    padding-inline: 14px;
  }
  .replay-actions {
    gap: 8px;
  }
}
@container (height < 410px) and (width >= 520px) {
  .summary,
  .summary:has(.receipt) {
    padding-left: calc(2cqw + var(--index-width));
  }
  .summary .poster {
    max-width: 100%;
  }
}
@container (width < 360px) {
  .front .primary {
    padding-left: 28px;
    gap: 18px;
    letter-spacing: 0.09em;
  }
}
@container (height < 520px) {
  .dates {
    top: 60%;
  }
  .front .actions {
    top: 79%;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .receipt .stamp {
    animation: stamp 0.42s 1.14s ease-out backwards;
  }
  @keyframes stamp {
    from {
      opacity: 0;
      scale: 1.24;
    }
    75% {
      scale: 0.96;
    }
  }
  .joined .primary::before {
    animation: button-glint ease-in-out var(--trail-cycle);
    animation-play-state: var(--drift-state, running);
  }
  .front .primary path {
    transition: transform 0.25s ease-out;
  }
  .front .primary:is(:hover, :focus-visible) path {
    transform: translateX(2px);
  }
  .active .front:not(.joined) > * {
    animation: reveal 0.65s ease-out backwards;
  }
  .active .front:not(.joined) h1 {
    animation-delay: 0.2s;
  }
  .active .front:not(.joined) .dates {
    animation-delay: 0.4s;
  }
  .active .front:not(.joined) .actions {
    animation: reveal 0.5s 0.65s ease-out backwards;
  }
  section :deep(.chapter-label),
  section :deep(.chapter-title),
  section :deep(.chapter-detail),
  .achievements :deep(.kicker),
  .achievements :deep(.toolbar),
  .achievements :deep(.award),
  .summary .poster,
  .summary .actions {
    animation: appear 640ms 350ms ease-out backwards;
  }
  section :deep(.chapter-title),
  .achievements :deep(.toolbar) {
    animation-delay: 520ms;
  }
  section :deep(.chapter-detail),
  .summary .actions {
    animation-delay: 1.12s;
  }
  .achievements :deep(.award) {
    animation-delay: 610ms;
  }
  .overview.leaving:has(+ .seasons.active) :deep(.chapter > :not(.atlas)),
  .overview.leaving:has(+ .seasons.active) :deep(.atlas b) {
    transition: opacity 0.24s;
    opacity: 0;
  }
  .voices.leaving :deep(.duet > div) {
    translate: -16% 0;
    transition: translate 0.5s;
  }
  .voices.leaving :deep(.duet > .mine) {
    translate: 16% 0;
  }
  .achievements :deep(.award:nth-child(2)) {
    animation-delay: 700ms;
  }
  .achievements :deep(.award:nth-child(3)) {
    animation-delay: 790ms;
  }
  .achievements :deep(.award:nth-child(4)) {
    animation-delay: 880ms;
  }
  .achievements :deep(.award:nth-child(5)) {
    animation-delay: 970ms;
  }
  @keyframes appear {
    from {
      opacity: 0;
      translate: 0 9px;
    }
  }
}
/* The spark reaches the button about a third of the way along the trail. */
@keyframes button-glint {
  0%,
  20%,
  46%,
  100% {
    opacity: 0.7;
    transform: scale(0.78);
  }
  33% {
    opacity: 1;
    transform: scale(1.25);
  }
}
@keyframes year-in {
  from {
    opacity: 0;
    transform: translateY(0.78em);
    filter: blur(8px);
  }
  70% {
    opacity: 0.9;
  }
}
@keyframes year-shine {
  from {
    background-position:
      100% center,
      0 0,
      0 0,
      0 0;
  }
}
@keyframes year-lift {
  from {
    top: 37%;
  }
}
@keyframes glint {
  0%,
  100% {
    transform: scale(0);
  }
  50% {
    transform: scale(1);
  }
}
@keyframes line-in {
  from {
    visibility: hidden;
    opacity: 0;
    filter: blur(2.5px);
    transform: translateY(14px);
  }
}
@keyframes line-out {
  to {
    opacity: 0;
    visibility: hidden;
    transform: translateY(-15px);
    filter: blur(3px);
  }
}
@keyframes reveal {
  from {
    opacity: 0;
    transform: translateY(17px);
  }
}
</style>
