<script setup lang="ts">
import { defineAsyncComponent, computed, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePreferredReducedMotion } from '@vueuse/core'
import dayjs from 'dayjs'
import type { AnalysisSession } from '@/types/base'
import { LoadingDots } from '@/components/UI'
import { useToast } from '@/composables/useToast'
import { reportError } from '@/services/log-report'
import logo from '@/assets/images/logo.svg'
import ReportOpening from './ReportOpening.vue'
import { useAnnualReport } from './useAnnualReport'

const props = defineProps<{ session: AnalysisSession; visible: boolean }>()
const playing = defineModel<boolean>('playing', { required: true })
const page = ref(0)
const year = defineModel<number>('year')
const { t, locale } = useI18n()
const { years, report, loading, failed, stage, retry } = useAnnualReport(
  props.session.id,
  year,
  toRef(props, 'visible')
)
const closingLine = computed(() => {
  const today = dayjs()
  if (report.value && report.value.year < today.year()) return t('browser.report.yearEnded')
  return today.month() === 11 ? t('browser.report.yearEnding') : t('browser.report.yearSoFar')
})
const words = computed(() => report.value?.words ?? [])
const toast = useToast()
const motion = usePreferredReducedMotion()
const opening = computed(() => playing.value && motion.value !== 'reduce')
const replayId = ref(0)
const story = ref<HTMLElement>()
const saving = ref(false)
const AchievementCollection = defineAsyncComponent(() => import('../achievements/AchievementCollection.vue'))
const emit = defineEmits<{ reveal: [] }>()
const ready = ref(false)
const advancing = ref(false)
const scenes = computed(() => [
  'cover',
  'overview',
  'rhythm',
  'topics',
  'peak',
  ...(isPrivate.value ? ['achievements'] : []),
  'summary',
])
function startAdvance() {
  advancing.value = ready.value && scenes.value[page.value] === 'achievements' && !document.hidden
}
function complete() {
  if (ready.value && props.visible && !document.hidden && scenes.value[page.value] === 'achievements') emit('reveal')
}
watch([year, () => props.visible, opening], () => {
  ready.value = false
  advancing.value = false
})
const isPrivate = computed(() => props.session.type === 'private')
const rightSpeakerId = computed(() => props.session.ownerId || report.value?.mostActiveMemberId)
const format = (value: number) => value.toLocaleString(locale.value)
const messages = (count: number) => t('browser.sessions.messages', { count: format(count) }, count)
const hour = (value: number) => String(value).padStart(2, '0') + ':00'
const monthName = (month: number) => new Date(2000, month).toLocaleDateString(locale.value, { month: 'short' })
const dates = computed(() => {
  if (!report.value) return ''
  const { first, last } = report.value
  return first.replaceAll('-', '.') + (first === last ? '' : ' — ' + last.slice(5).replace('-', '.'))
})
const peakMonth = computed(() => report.value?.months.reduce((best, m) => (m.count > best.count ? m : best)))
const peakDate = computed(() =>
  dayjs(report.value?.peakDay.date).toDate().toLocaleDateString(locale.value, {
    month: 'long',
    day: 'numeric',
  })
)
const summary = computed<[string, number][]>(() => {
  const data = report.value
  if (!data) return []
  return [
    [t('analysis.overview.identity.activeDays'), data.activeDays],
    [t('analysis.overview.identity.totalMessages'), data.total],
    [t('analysis.overview.identity.totalCharacters'), data.characters],
    data.images
      ? [t('analysis.overview.statCards.imageMessages'), data.images]
      : [t('analysis.overview.identity.dailyAvgMessages'), Math.round(data.total / data.activeDays)],
  ]
})

function onScroll() {
  const el = story.value
  if (!el) return
  const middle = el.scrollTop + el.clientHeight / 2
  const next = Math.max(
    0,
    Array.from(el.children).filter((section) => (section as HTMLElement).offsetTop <= middle).length - 1
  )
  if (next !== page.value) {
    if (advancing.value && next === page.value + 1) complete()
    ready.value = false
    advancing.value = false
    page.value = next
  }
}
function advance(index: number) {
  complete()
  goTo(index + 1)
}
function goTo(index: number) {
  const el = story.value
  const target = el?.children[index] as HTMLElement | undefined
  if (!el || !target) return
  const smooth = index && motion.value !== 'reduce'
  el.scrollTo({ top: target.offsetTop, behavior: smooth ? 'smooth' : 'instant' })
  target.focus({ preventScroll: true })
}
function replay() {
  page.value = 0
  if (motion.value === 'reduce') goTo(0)
  else {
    replayId.value++
    playing.value = true
  }
}
watch(
  () => props.visible,
  () => {
    page.value = 0
  }
)
watch(motion, () => {
  playing.value = false
})

async function savePoster() {
  const poster = story.value?.querySelector<HTMLElement>('.poster')
  if (!poster || saving.value) return
  saving.value = true
  try {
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
      @scroll.passive="onScroll"
      @touchstart.passive="startAdvance"
      @wheel.passive="startAdvance"
      @keydown="startAdvance"
    >
      <section
        v-for="(scene, index) in opening ? ['cover'] : scenes"
        :key="scene"
        :class="[scene, { active: page === index }]"
        tabindex="-1"
      >
        <ReportOpening
          v-if="scene === 'cover'"
          :key="motion"
          v-slot="{ joined }"
          :autoplay="opening"
          :session-id="session.id"
          :right-speaker-id="rightSpeakerId"
          :months="report.months"
          :range="report.timeFilter"
          @finish="playing = false"
        >
          <div class="front" :class="{ joined }" :inert="opening">
            <div v-if="!joined" class="emblem" aria-hidden="true">
              <div class="note">
                <i v-for="height in [10, 22, 13, 31, 21, 12, 18, 8]" :key="height" :style="{ height: height + '%' }" />
              </div>
              <div class="typing"><i v-for="n in 3" :key="n" /></div>
              <svg viewBox="0 0 220 132" fill="currentColor">
                <path
                  d="M28 3Q30 19 44 20Q30 21 28 37Q26 21 12 20Q26 19 28 3M202 22Q203 32 213 34Q203 35 202 46Q201 35 191 34Q201 32 202 22M52 100Q53 108 60 109Q53 110 52 118Q51 110 44 109Q51 108 52 100"
                />
              </svg>
            </div>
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
                <UIcon name="i-heroicons-arrow-right" class="size-5" />
              </button>
            </div>
          </div>
        </ReportOpening>

        <template v-else-if="scene === 'overview' && peakMonth">
          <div class="chapter">
            <h2>{{ t('browser.report.overview') }}</h2>
            <div class="hero">
              <i18n-t keypath="browser.report.days" scope="global" :plural="report.activeDays">
                <template #days>
                  <strong>{{ format(report.activeDays) }}</strong>
                </template>
              </i18n-t>
            </div>
            <p class="line-clamp-3">
              {{
                report.memberCount === 1
                  ? messages(report.total)
                  : isPrivate
                    ? t('browser.report.privateIntro', { name: session.name, count: format(report.total) })
                    : t('browser.report.groupIntro', {
                        members: format(report.memberCount),
                        count: format(report.total),
                      })
              }}
            </p>
            <div class="months" aria-hidden="true">
              <div v-for="m in report.months" :key="m.month" :class="{ hot: m.month === peakMonth.month }">
                <i :style="{ height: (m.count / peakMonth.count) * 100 + '%' }" />
                <small>{{ m.month + 1 }}</small>
              </div>
            </div>
            <p class="caption">
              {{
                t('browser.report.peakMonth', { month: monthName(peakMonth.month), count: messages(peakMonth.count) })
              }}
            </p>
          </div>
        </template>

        <template v-else-if="scene === 'rhythm'">
          <div class="chapter">
            <h2>{{ t('browser.report.meeting') }}</h2>
            <div class="hero">
              <strong>{{ hour(report.peakHour.hour) }}</strong>
            </div>
            <p>
              {{
                t(
                  'browser.report.hourCount',
                  {
                    start: hour(report.peakHour.hour),
                    end: hour(report.peakHour.hour + 1),
                    count: format(report.peakHour.messageCount),
                  },
                  report.peakHour.messageCount
                )
              }}
            </p>
            <div class="wave" aria-hidden="true">
              <i
                v-for="slot in report.hours"
                :key="slot.hour"
                :class="{ hot: slot.hour === report.peakHour.hour }"
                :style="{ height: (slot.messageCount / report.peakHour.messageCount) * 100 + '%' }"
              />
            </div>
            <div class="axis">
              <small v-for="n in [0, 6, 12, 18, 24]" :key="n">{{ hour(n) }}</small>
            </div>
          </div>
        </template>

        <template v-else-if="scene === 'topics'">
          <div v-if="words.length" class="chapter">
            <h2>{{ t('browser.report.words') }}</h2>
            <div class="hero">
              <strong class="word" :class="{ long: words[0].word.length > 5 }">{{ words[0].word }}</strong>
            </div>
            <p>{{ t('browser.report.frequency', { count: format(words[0].count) }, words[0].count) }}</p>
            <div v-if="words.length > 1" class="cloud">
              <span v-for="item in words.slice(1)" :key="item.word" class="truncate">{{ item.word }}</span>
            </div>
          </div>
          <div v-else class="chapter">
            <h2>{{ t('browser.report.weekTitle') }}</h2>
            <div class="hero">
              <strong>{{ Math.round((report.weekend / report.total) * 100) }}%</strong>
            </div>
            <p>{{ t('browser.report.weekCount', { count: format(report.weekend) }, report.weekend) }}</p>
            <div class="split"><i :style="{ width: (report.weekend / report.total) * 100 + '%' }" /></div>
            <div class="axis">
              <small>{{ t('browser.report.weekends') }} · {{ format(report.weekend) }}</small>
              <small>{{ t('browser.report.weekdays') }} · {{ format(report.total - report.weekend) }}</small>
            </div>
          </div>
        </template>

        <template v-else-if="scene === 'peak'">
          <div class="chapter">
            <h2>{{ t('browser.report.peakTitle') }}</h2>
            <div class="hero">
              <strong class="date">{{ peakDate }}</strong>
            </div>
            <p>
              {{
                isPrivate || report.participantCount === 1
                  ? t(
                      'browser.report.peak',
                      { count: format(report.peakDay.messageCount) },
                      report.peakDay.messageCount
                    )
                  : t('browser.report.groupPeak', {
                      members: format(report.participantCount),
                      count: format(report.peakDay.messageCount),
                    })
              }}
            </p>
            <div class="speakers" :class="{ crowd: report.speakers.length > 2 }">
              <div
                v-for="speaker in report.speakers"
                :key="speaker.platformId"
                :class="{ right: speaker.platformId === rightSpeakerId }"
              >
                <span class="truncate">{{ speaker.name }}</span>
                <b>{{ messages(speaker.messageCount) }}</b>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="scene === 'achievements'">
          <AchievementCollection
            v-if="page === index"
            :key="report.year"
            :session-id="session.id"
            :year="report.year"
            @ready="ready = true"
          />
        </template>
        <template v-else>
          <div class="poster">
            <div class="brand">
              <img :src="logo" alt="" />
              ChatLab
            </div>
            <div class="year">{{ report.year }}</div>
            <h2 class="line-clamp-2">{{ session.name }}</h2>
            <p>{{ dates }}</p>
            <dl>
              <div v-for="[label, value] in summary" :key="label">
                <dt>{{ label }}</dt>
                <dd>{{ format(value) }}</dd>
              </div>
            </dl>
            <div class="signature" aria-hidden="true">
              <i
                v-for="slot in report.hours"
                :key="slot.hour"
                :style="{ height: (slot.messageCount / report.peakHour.messageCount) * 100 + '%' }"
              />
            </div>
            <small>
              {{
                t('browser.analysis.busiestHour', {
                  start: hour(report.peakHour.hour),
                  end: hour(report.peakHour.hour + 1),
                })
              }}
            </small>
          </div>
          <div class="actions">
            <button type="button" class="primary" :disabled="saving" @click="savePoster">
              <UIcon name="i-heroicons-arrow-down-tray" class="size-5" />
              {{ saving ? t('common.generating') : t('browser.report.save') }}
            </button>
            <button type="button" class="replay" @click="replay">
              <UIcon name="i-heroicons-arrow-path" />
              {{ t('browser.report.replay') }}
            </button>
          </div>
        </template>
        <button v-if="index > 0 && index < scenes.length - 1" type="button" class="next" @click="advance(index)">
          <span v-if="scene === 'achievements' && ready">{{ t('browser.achievements.done') }}</span>
          <span v-else>{{ index }} / {{ scenes.length - 1 }}</span>
          <UIcon name="i-heroicons-chevron-down" class="size-4" />
        </button>
      </section>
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
  </div>
</template>

<style scoped>
.annual {
  --ink: light-dark(#202138, #fff6fc);
  --muted: light-dark(#66667d, #c4bbd0);
  --paper: light-dark(#fff, #342b3b);
  --base: light-dark(#faf9fc, #1c1925);
  --accent: light-dark(#ed2a78, #ff85bb);
  --pink: light-dark(#f82a83, #d62271);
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
  --u: min(1cqw, 0.54cqh, 5px);
  position: relative;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  overscroll-behavior-y: contain;
  text-align: center;
}
.story::-webkit-scrollbar {
  display: none;
}
section {
  position: relative;
  display: flex;
  align-items: center;
  flex-direction: column;
  justify-content: center;
  min-height: 100%;
  padding: var(--top) 6.5cqw var(--bottom);
  scroll-snap-align: start;
  scroll-snap-stop: always;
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
section:nth-child(even):not(.overview) {
  background:
    radial-gradient(ellipse 85% 48% at 95% 29%, var(--lavender), transparent),
    radial-gradient(ellipse 100% 62% at 12% 72%, var(--rose), transparent) var(--base);
}
.front,
.chapter,
.actions {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.front,
.chapter {
  width: min(100%, 420px);
}
.emblem {
  position: relative;
  width: calc(48 * var(--u));
  aspect-ratio: 220/132;
  margin: 0 auto calc(6 * var(--u));
}
.emblem svg {
  position: absolute;
  inset: 0;
  color: var(--pink);
}
.note,
.typing {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 51%;
  height: 56%;
  gap: 5%;
  border-radius: 40% / 50%;
  box-shadow: 0 9px 30px var(--shadow);
}
.note {
  left: 9%;
  top: 17%;
  transform: rotate(-13deg);
  background: var(--paper);
  border-bottom-left-radius: 8%;
}
.note i {
  width: 4%;
  border-radius: 8px;
  background: var(--accent);
}
.typing {
  bottom: 12%;
  right: 9%;
  transform: rotate(10deg);
  background: linear-gradient(155deg, #ff86bb 0%, #ff4798 41%, #f52778);
  border-bottom-right-radius: 8%;
  box-shadow:
    0 9px 28px #e62b7730,
    inset 0 2px 4px #fff4;
}
.typing i {
  width: 10%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: white;
}
h1,
h2 {
  font-size: clamp(21px, 6.6 * var(--u), 32px);
  font-weight: 650;
  letter-spacing: -0.035em;
  line-height: 1.35;
  text-wrap: balance;
}
.year,
.hero strong {
  display: block;
  font:
    700 calc(25 * var(--u))/1.1 'Avenir Next',
    system-ui,
    sans-serif;
  letter-spacing: -0.05em;
  color: var(--accent);
  padding-right: 0.07em;
}
.year {
  margin-bottom: calc(3.5 * var(--u));
  background: linear-gradient(115deg, var(--accent), light-dark(#fb68ab, #ffaecb));
  background-clip: text;
  color: transparent;
}
.dates {
  position: relative;
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 8px auto 0;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  min-height: 44px;
}
.dates select {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}
.dates:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.actions {
  gap: 12px;
  margin-top: calc(15 * var(--u));
}
.cover:not(.active) {
  --drift-state: paused;
}
.front.joined {
  position: relative;
  width: min(88%, 420px);
  --pop: 0.5s cubic-bezier(0.32, 1.35, 0.6, 1) backwards;
  --leave: 0.38s calc(var(--cover-delay) + 2.4s) ease-in-out forwards;
}
.joined h1 {
  position: relative;
  width: 100%;
}
.lead,
.closing {
  position: absolute;
  inset-inline: 0;
  font-size: 0.95em;
}
.lead {
  top: 0;
  --drop: calc(24 * var(--u));
  animation:
    cover-pop var(--pop) var(--cover-delay),
    lift 0.52s calc(var(--cover-delay) + 0.31s) ease-in-out backwards,
    leave var(--leave);
}
.joined .year {
  --drop: calc(17 * var(--u));
  --rise: calc(10 * var(--u));
  animation:
    cover-pop var(--pop) calc(var(--cover-delay) + 0.58s),
    lift 0.83s calc(var(--cover-delay) + 2.42s) ease-in-out backwards;
}
.closing {
  top: calc(47 * var(--u));
  animation:
    cover-pop var(--pop) calc(var(--cover-delay) + 1s),
    leave var(--leave);
}
.joined .cover-title {
  display: block;
  animation: cover-pop var(--pop) calc(var(--cover-delay) + 2.77s);
}
.joined .dates {
  animation: cover-pop var(--pop) calc(var(--cover-delay) + 2.94s);
}
.joined .actions {
  margin-top: calc(12 * var(--u));
  animation: cover-pop var(--pop) calc(var(--cover-delay) + 3.23s);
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
  border-radius: 40px;
  min-width: 186px;
  min-height: 54px;
  padding: 0 29px;
  background: var(--pink);
  color: white;
  font-weight: 600;
  box-shadow: 0 10px 26px #e923762e;
  transition: transform 0.2s;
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
.next {
  position: absolute;
  bottom: calc(9px + env(safe-area-inset-bottom));
  padding: 0 16px;
  font:
    500 13px/1.4 system-ui,
    sans-serif;
  font-variant-numeric: tabular-nums;
}
.hero {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 0.4em;
  max-width: 100%;
  margin: calc(5 * var(--u)) 0;
  font-size: clamp(20px, 6 * var(--u), 32px);
  font-weight: 600;
  color: var(--accent);
}
.hero strong {
  font-size: max(48px, 21 * var(--u));
}
p {
  font-size: clamp(15px, 4.3 * var(--u), 20px);
  line-height: 1.8;
  text-wrap: balance;
  white-space: pre-line;
}
.months,
.wave,
.signature,
.axis {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}
.wave,
.months {
  gap: 1.55%;
  margin-top: calc(15 * var(--u));
  height: calc(31 * var(--u));
}
.months {
  gap: 3%;
  margin-bottom: 32px;
}
.months div {
  flex: 1;
  display: flex;
  align-items: end;
  justify-content: center;
  height: 100%;
  position: relative;
  border-radius: 20px;
  background: color-mix(in srgb, var(--paper) 65%, transparent);
}
.months small {
  position: absolute;
  top: calc(100% + 8px);
  font-size: 12px;
}
.months i,
.wave i,
.signature i {
  display: block;
  flex: 1;
  border-radius: 20px;
  background: color-mix(in srgb, var(--accent) 38%, transparent);
  transform-origin: bottom;
}
.wave i,
.signature i {
  min-height: 4px;
  transform-origin: center;
}
.hot small {
  color: var(--accent);
  font-weight: 700;
}
.hot i,
.wave .hot {
  background: var(--accent);
}
.caption {
  font-size: 14px;
  margin-top: 14px;
}
.axis {
  margin-top: 14px;
}
.axis small {
  font-size: 12px;
}
.hero .word {
  font-size: max(38px, 16 * var(--u));
  line-height: 1.38;
  letter-spacing: -0.045em;
  overflow-wrap: anywhere;
}
.hero .long {
  font-size: max(27px, 9 * var(--u));
}
.cloud {
  display: flex;
  justify-content: center;
  align-items: center;
  flex-wrap: wrap;
  max-width: 100%;
  margin-top: calc(12 * var(--u));
  gap: calc(5 * var(--u));
  font-size: clamp(17px, 5 * var(--u), 25px);
  color: var(--muted);
  font-weight: 550;
}
.cloud span {
  max-width: 45%;
}
.cloud span:nth-child(3n + 1) {
  font-size: 1.26em;
  transform: rotate(-6deg);
  color: var(--accent);
}
.cloud span:nth-child(3n + 2) {
  color: var(--ink);
  transform: rotate(4deg);
}
.split {
  width: 100%;
  margin-top: calc(13 * var(--u));
  border-radius: 15px;
  background: var(--paper);
  overflow: hidden;
}
.split i {
  display: block;
  height: 14px;
  background: var(--pink);
}
.hero .date {
  font-size: max(35px, 13 * var(--u));
  line-height: 1.36;
  letter-spacing: -0.04em;
}
.speakers {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: calc(10 * var(--u));
}
.speakers div {
  display: flex;
  align-self: start;
  min-width: 70%;
  align-items: center;
  justify-content: space-between;
  max-width: 92%;
  gap: 16px;
  background: var(--paper);
  box-shadow: 0 4px 24px var(--shadow);
  border-radius: 22px 22px 22px 5px;
  padding: 13px 19px;
  font-size: 15px;
}
.speakers .right {
  align-self: end;
  background: var(--pink);
  color: #fff;
  border-radius: 22px 22px 5px;
}
.speakers b {
  white-space: nowrap;
  font-weight: 600;
}
.crowd {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: min(10px, 1.2cqh);
}
.crowd div {
  max-width: 100%;
  flex-direction: column;
  padding: min(10px, 1.2cqh);
  gap: 1px;
  font-size: 13px;
}
.crowd span {
  max-width: 100%;
}
.summary {
  padding-bottom: calc(10px + env(safe-area-inset-bottom));
}
.poster {
  width: min(100%, 386px);
  padding: clamp(18px, 8 * var(--u), 36px) 5%;
  border-radius: 28px;
  background-color: var(--paper);
  background-image: radial-gradient(ellipse 88% 44% at 50% 18%, var(--rose), transparent);
  box-shadow: 0 15px 44px var(--shadow);
}
.brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.025em;
}
.brand img {
  width: 21px;
  height: 21px;
}
.poster .year {
  font-size: clamp(44px, 16 * var(--u), 74px);
  margin: calc(5 * var(--u)) 0 4px;
  color: var(--accent);
  background: none;
}
.poster h2 {
  font-size: clamp(18px, 5.5 * var(--u), 27px);
}
.poster p {
  margin-top: 6px;
  font-size: 13px;
  white-space: normal;
}
dl {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: calc(4 * var(--u)) 12px;
  border-top: 1px dashed color-mix(in srgb, var(--muted) 25%, transparent);
  margin-top: calc(6 * var(--u));
  padding-top: calc(6 * var(--u));
}
dl div {
  display: flex;
  flex-direction: column-reverse;
}
dt {
  color: var(--muted);
  font-size: 13px;
}
dd {
  font-weight: 700;
  font-size: clamp(18px, 6 * var(--u), 28px);
  letter-spacing: -0.045em;
}
.signature {
  margin: calc(6 * var(--u)) auto 8px;
  height: calc(10 * var(--u));
  gap: 1.2%;
  width: 75%;
}
.signature i {
  background: var(--accent);
}
.summary .actions {
  margin-top: calc(7 * var(--u));
  gap: 5px;
}
.replay {
  font-size: 14px;
}
@container (height < 740px) {
  .poster {
    padding-block: 14px;
  }
  .poster .year {
    font-size: 42px;
    margin-top: 10px;
  }
  dl {
    margin-top: 12px;
    padding-top: 12px;
    row-gap: 9px;
  }
  .signature {
    margin-top: 12px;
  }
  .summary .actions {
    flex-direction: row-reverse;
    gap: 16px;
    margin-top: 14px;
  }
  .summary .primary {
    min-width: 0;
    min-height: 46px;
    padding: 0 18px;
  }
}
@container (height < 450px) {
  .joined .actions {
    margin-top: 4px;
  }
  .joined .primary {
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .cover:not(.active) .front:not(.joined),
  .cover.active + .overview .chapter {
    visibility: hidden;
  }
  .active .chapter > *,
  .active .front:not(.joined) > *,
  .active .poster {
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
  .active .chapter .hero {
    animation-delay: 0.1s;
  }
  .active .chapter p {
    animation-delay: 0.22s;
  }
  .active .chapter > div:not(.hero) {
    animation-delay: 0.3s;
  }
  .active .wave i,
  .active .months i {
    animation: grow 0.65s 0.32s ease-out backwards;
  }
  .active .typing i {
    animation: pulse 1.8s ease-in-out infinite;
  }
  .active .typing i:nth-child(2) {
    animation-delay: 0.13s;
  }
  .active .typing i:nth-child(3) {
    animation-delay: 0.26s;
  }
}
@keyframes cover-pop {
  from {
    visibility: hidden;
    opacity: 0;
    transform: translateY(var(--rise, 19px)) scale(0.9);
  }
  20% {
    opacity: 0.18;
  }
  65% {
    opacity: 1;
  }
}
@keyframes lift {
  from {
    translate: 0 var(--drop);
  }
}
@keyframes leave {
  to {
    opacity: 0;
    visibility: hidden;
    transform: translateY(-18px);
  }
}
@keyframes reveal {
  from {
    opacity: 0;
    transform: translateY(17px);
  }
}
@keyframes grow {
  from {
    transform: scaleY(0);
  }
}
@keyframes pulse {
  0%,
  38%,
  100% {
    transform: none;
  }
  19% {
    transform: translateY(-50%);
  }
}
</style>
