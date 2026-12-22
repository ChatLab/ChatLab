<script setup lang="ts">
import { computed, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePreferredReducedMotion } from '@vueuse/core'
import dayjs from 'dayjs'
import type { AnalysisSession } from '@/types/base'
import { LoadingDots } from '@/components/UI'
import ReportIllustration from './ReportIllustration.vue'
import { useAnnualReport } from './useAnnualReport'

const props = defineProps<{ session: AnalysisSession; visible: boolean }>()
const page = defineModel<number>('page', { required: true })
const year = defineModel<number>('year')
const { t, locale } = useI18n()
const { years, report, loading, failed, words, retry } = useAnnualReport(
  props.session.id,
  year,
  page,
  toRef(props, 'visible')
)
const story = ref<HTMLElement>()
const motion = usePreferredReducedMotion()
const scenes = ['cover', 'evening', 'topics', 'media', 'people']
const colors = ['porcelain', 'lemon', 'aqua', 'gold', 'salmon', 'porcelain', 'lemon', 'aqua']
const isPrivate = computed(() => props.session.type === 'private')
const format = (value: number) => value.toLocaleString(locale.value)
const messages = (count: number) => t('browser.sessions.messages', { count: format(count) }, count)
const privateName = computed(() => {
  const name = Array.from(props.session.name)
  return name.length > 12 ? name.slice(0, 12).join('') + '…' : props.session.name
})
const hour = (value: number) => String(value).padStart(2, '0') + ':00'
const dates = computed(() => {
  if (!report.value) return ''
  const { first, last } = report.value
  return first.replaceAll('-', '.') + (first === last ? '' : ' — ' + last.slice(5).replace('-', '.'))
})
const peakDate = computed(() =>
  dayjs(report.value?.peakDay.date).toDate().toLocaleDateString(locale.value, {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  })
)
const signs = computed(() => {
  if (words.value && words.value.length === 2) return words.value
  if (!report.value) return []
  const { total, weekend } = report.value
  return [
    { word: t('browser.report.weekdays'), count: total - weekend },
    { word: t('browser.report.weekends'), count: weekend },
  ]
})

function onScroll() {
  const el = story.value
  if (!el) return
  const middle = el.scrollTop + el.clientHeight / 2
  page.value = Math.max(
    0,
    Array.from(el.children).filter((section) => (section as HTMLElement).offsetTop <= middle).length - 1
  )
}
function goTo(index: number, animate = true) {
  const el = story.value
  const target = el?.children[index] as HTMLElement | undefined
  if (!el || !target) return
  el.scrollTo({ top: target.offsetTop, behavior: animate && index && motion.value !== 'reduce' ? 'smooth' : 'instant' })
  if (animate) target.querySelector<HTMLButtonElement>('footer button')?.focus({ preventScroll: true })
}
watch(story, () => goTo(page.value, false), { flush: 'post' })
</script>

<template>
  <div class="annual" :class="{ 'private-chat': isPrivate }" :inert="!visible">
    <ReportIllustration scene="symbols" class="absolute" />
    <article v-if="report" ref="story" class="story" :aria-label="t('browser.report.title')" @scroll.passive="onScroll">
      <section v-for="(scene, index) in scenes" :key="scene" :class="scene">
        <template v-if="scene === 'cover'">
          <div class="intro">
            <div class="date relative flex w-fit items-center gap-1">
              {{ dates }}
              <template v-if="years.length > 1">
                <UIcon name="i-heroicons-chevron-down" class="size-4" />
                <select
                  v-model="year"
                  class="absolute inset-0 size-full cursor-pointer opacity-0"
                  :aria-label="t('common.timeSelect.mode.year')"
                  @change="page = 0"
                >
                  <option v-for="y in years" :key="y" :value="y">
                    {{ t('common.timeSelect.year.label', { year: y }) }}
                  </option>
                </select>
              </template>
            </div>
            <h1>
              {{ t('browser.report.intro') }}
              <br />
              <i18n-t keypath="browser.report.days" scope="global" :plural="report.activeDays">
                <template #days>
                  <strong>{{ format(report.activeDays) }}</strong>
                </template>
              </i18n-t>
            </h1>
            <p class="line-clamp-2">
              {{
                report.memberCount === 1
                  ? messages(report.total)
                  : isPrivate
                    ? t('browser.report.privateIntro', { name: privateName, count: format(report.total) })
                    : t('browser.report.groupIntro', {
                        members: format(report.memberCount),
                        count: format(report.total),
                      })
              }}
            </p>
          </div>
          <ReportIllustration scene="sunset" class="sunset" />
        </template>

        <template v-else-if="scene === 'evening'">
          <ReportIllustration scene="moon" class="moon" />
          <h2>
            {{ hour(report.peakHour.hour) }}
            <br />
            {{ t('browser.report.meeting') }}
          </h2>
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
          <div class="bars" aria-hidden="true">
            <i
              v-for="slot in report.hours"
              :key="slot.hour"
              :style="{ height: (slot.messageCount / report.peakHour.messageCount) * 100 + '%' }"
              :class="{ hot: slot.hour === report.peakHour.hour }"
            >
              <b v-if="slot.hour === report.peakHour.hour">{{ hour(slot.hour) }}</b>
            </i>
          </div>
          <div class="axis" aria-hidden="true">
            <span v-for="n in [0, 6, 12, 18, 24]" :key="n">{{ hour(n) }}</span>
          </div>
          <ReportIllustration scene="dawn" class="dawn" />
        </template>

        <template v-else-if="scene === 'topics'">
          <template v-if="words && words.length === 2">
            <h2 v-if="words[0].count > words[1].count">
              {{ t('browser.report.compare', { word: words[1].word }) }}
              <br />
              {{ t('browser.report.favorite', { word: words[0].word }) }}
            </h2>
            <h2 v-else>{{ t('browser.report.tie', { first: words[0].word, second: words[1].word }) }}</h2>
            <p>{{ t('browser.report.frequency', { word: words[0].word, count: format(words[0].count) }) }}</p>
          </template>
          <template v-else-if="words">
            <h2>{{ t('browser.report.weekTitle') }}</h2>
            <p>{{ t('browser.report.weekCount', { count: format(report.weekend) }) }}</p>
          </template>
          <div v-else role="status" :aria-label="t('common.loading')"><LoadingDots /></div>
          <div class="signs">
            <ReportIllustration scene="signs" />
            <template v-if="words">
              <span v-for="(sign, i) in signs" :key="i">
                <b class="truncate">{{ sign.word }}</b>
                {{ format(sign.count) }}
              </span>
            </template>
          </div>
        </template>

        <template v-else-if="scene === 'media'">
          <h2>
            {{ t(report.images ? 'browser.report.photos' : 'browser.report.perDay') }}
            <br />
            {{
              report.images
                ? t('browser.report.photoCount', { count: format(report.images) })
                : messages(Math.round(report.total / report.activeDays))
            }}
          </h2>
          <p v-if="report.images">
            {{
              t('browser.report.photoAverage', {
                count: (report.images / report.activeDays).toLocaleString(locale, { maximumSignificantDigits: 2 }),
              })
            }}
          </p>
          <p v-else>
            {{
              t(
                'browser.report.dailyAverage',
                { days: format(report.activeDays), count: format(report.total) },
                report.activeDays
              )
            }}
          </p>
          <ReportIllustration scene="photos" class="photos" />
        </template>

        <template v-else>
          <div class="date">{{ peakDate }}</div>
          <h2>
            {{
              isPrivate || report.participantCount === 1
                ? t('browser.report.privatePeak')
                : t(
                    report.memberCount === report.participantCount
                      ? 'browser.report.everyone'
                      : 'browser.report.participants',
                    { count: format(report.participantCount) }
                  )
            }}
          </h2>
          <p>
            {{ t('browser.report.peak', { count: format(report.peakDay.messageCount) }, report.peakDay.messageCount) }}
          </p>
          <div class="party" :class="{ 'small-party': report.names.length <= 2 }">
            <span v-for="(name, i) in report.names" :key="i">
              <svg
                aria-hidden="true"
                viewBox="0 0 60 60"
                :style="{ color: 'var(--cl-' + colors[i] + ')', transform: 'rotate(' + (i % 2 ? 6 : -6) + 'deg)' }"
              >
                <use href="#cl-face" />
                <path v-if="i === 0" d="M10 16Q16-4 43 9l10 9H9Z" fill="var(--cl-rouge)" />
                <g v-else-if="i === 1">
                  <path d="M9 15Q24-8 47 14Z" fill="var(--cl-blue)" />
                  <path d="M10 14h37" stroke="var(--cl-aqua)" stroke-linecap="round" stroke-width="6" />
                </g>
                <path v-else-if="i === 3" d="m24 9-9-7q-1 12 9 7m0 0q9 6 11-8Z" fill="var(--cl-blue)" />
                <circle v-else-if="i === 5" cx="29" cy="7" r="6" fill="var(--cl-rouge)" />
                <path v-else-if="i === 7" d="M8 15Q15-3 35 5l18 12H8Z" fill="var(--cl-iris)" />
              </svg>
              <span class="max-w-full truncate">{{ name }}</span>
            </span>
          </div>
        </template>

        <footer>
          <span aria-hidden="true">
            <svg><use href="#cl-brand" /></svg>
            ChatLab
          </span>
          <button type="button" @click="goTo((index + 1) % scenes.length)">
            <template v-if="index === scenes.length - 1">{{ t('browser.report.replay') }}</template>
            <template v-else>
              {{ index + 1 }} / {{ scenes.length }}
              <UIcon name="i-heroicons-chevron-down" class="size-[19px]" />
            </template>
          </button>
        </footer>
      </section>
    </article>
    <div v-else class="flex h-full flex-col items-center justify-center gap-3 px-5 text-center" role="status">
      <LoadingDots v-if="loading" />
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
  --cl-ink: light-dark(#26233e, #fff1ed);
  --cl-sky: light-dark(#fff4f2, #262036);
  --cl-peach: light-dark(#ffcec6, #72435d);
  --cl-paper: light-dark(#fff4e9, #332337);
  --cl-gold: light-dark(#ffcf8f, #b66269);
  --cl-sun: light-dark(#fff3c5, #ffdc97);
  --cl-salmon: light-dark(#fc9a86, #a35064);
  --cl-mauve: light-dark(#c37494, #733c65);
  --cl-plum: light-dark(#663b63, #4b2043);
  --cl-iris: light-dark(#8764a1, #634677);
  --cl-ocean: light-dark(#514579, #3b3260);
  --cl-indigo: light-dark(#393364, #312a52);
  --cl-night: light-dark(#1d2145, #141835);
  --cl-starlight: light-dark(#fffbef, #fff6f4);
  --cl-dusk: light-dark(#413968, #292751);
  --cl-star: light-dark(#ffe1c6, #ffe5be);
  --cl-porcelain: light-dark(#fffef9, #fff8ef);
  --cl-lemon: light-dark(#ffdc75, #ffe099);
  --cl-aqua: light-dark(#89ded3, #80cfca);
  --cl-blue: light-dark(#398f98, #328597);
  --cl-charcoal: light-dark(#241931, #231833);
  --cl-rouge: light-dark(#ff476b, #ff6280);
  --cl-cherry: light-dark(#c62652, #cf234e);
  --cl-accent: light-dark(#c1194b, #ff94ac);
  --top: calc(60px + env(safe-area-inset-top));
  --bottom: calc(58px + env(safe-area-inset-bottom));
  position: absolute;
  inset: 0;
  container-type: size;
  color: var(--cl-ink);
  background: var(--cl-sky);
  font:
    400 15px/1.55 'PingFang SC',
    'Hiragino Sans GB',
    'Microsoft YaHei',
    sans-serif;
}
.annual[inert] {
  visibility: hidden;
}
.private-chat .cover {
  --cl-sky: light-dark(#edf8ff, #1d243e);
  --cl-peach: light-dark(#c2e2fc, #544671);
  --cl-gold: light-dark(#ffdbb0, #835571);
}
.story {
  position: relative;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  scroll-snap-type: y mandatory;
  scrollbar-width: none;
  overscroll-behavior-y: contain;
  --unit: min(1cqw, 0.61cqh);
}
.story::-webkit-scrollbar {
  display: none;
}
section {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 100%;
  padding: var(--top) 7.7cqw var(--bottom);
  isolation: isolate;
  scroll-snap-align: start;
  scroll-snap-stop: always;
  overflow-wrap: anywhere;
}
.cover {
  padding: var(--top) 0 0;
  background: var(--cl-sky);
}
.intro {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 0 7.7cqw 2cqw;
  background: linear-gradient(var(--cl-sky), var(--cl-peach));
}
.date {
  font:
    600 max(13px, 3.65 * var(--unit))/1.55 'Avenir Next',
    'PingFang SC',
    sans-serif;
  letter-spacing: 0.05em;
  color: var(--cl-accent);
}
.date:has(select) {
  min-height: 44px;
  margin: -10px 0;
}
.date:focus-within {
  outline: 2px solid currentColor;
}
h1,
h2 {
  font-weight: 750;
  letter-spacing: -0.045em;
  line-height: 1.32;
  text-wrap: balance;
  white-space: pre-line;
}
h1 {
  margin-top: calc(4 * var(--unit));
  font-size: max(26px, 9.5 * var(--unit));
}
h1 strong {
  font:
    800 1.36em/1 'Avenir Next',
    system-ui,
    sans-serif;
  letter-spacing: -0.068em;
}
h2 {
  font-size: max(24px, 7.55 * var(--unit));
  line-height: 1.4;
}
p {
  font-size: max(14px, 3.95 * var(--unit));
  line-height: 1.7;
  margin-top: calc(3.7 * var(--unit));
  text-wrap: pretty;
}
.sunset,
.dawn,
.signs svg {
  display: block;
  width: 100%;
}
.sunset {
  background: var(--cl-night);
  margin-top: -1px;
}
.evening {
  padding-bottom: calc(var(--bottom) + 26cqw);
  color: var(--cl-starlight);
  background: linear-gradient(var(--cl-night) 32%, var(--cl-dusk));
}
.evening p {
  text-wrap: balance;
}
.evening:before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  opacity: 0.65;
  background:
    radial-gradient(circle at 12% 24%, var(--cl-star) 1px, transparent 1.5px) 0 0/88px 94px,
    radial-gradient(circle at 78% 60%, var(--cl-star) 0.6px, transparent 1px) 0 0/58px 81px;
  mask-image: linear-gradient(110deg, transparent 22%, black 76%);
}
.evening:after {
  content: '';
  position: absolute;
  inset: auto 0 0;
  height: var(--bottom);
  background: var(--cl-paper);
  z-index: -1;
}
.moon {
  position: absolute;
  width: calc(17 * var(--unit));
  right: 6cqw;
  top: max(14%, var(--top));
  z-index: -1;
  transform: rotate(-13deg);
}
.dawn {
  position: absolute;
  bottom: calc(var(--bottom) - 1px);
  left: 0;
}
.bars {
  display: flex;
  align-items: end;
  gap: 1.06cqw;
  height: calc(30 * var(--unit));
  margin-top: max(42px, 13 * var(--unit));
}
.bars i {
  background: linear-gradient(var(--cl-mauve), var(--cl-iris));
  border-radius: 10px 10px 3px 3px;
  flex: 1;
  position: relative;
}
.bars .hot {
  background: var(--cl-lemon);
}
.hot b {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  color: var(--cl-lemon);
  font:
    700 14px/1.2 'Avenir Next',
    sans-serif;
  white-space: nowrap;
}
.axis {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  margin-top: 10px;
  opacity: 0.82;
}
.topics {
  background: var(--cl-paper);
}
.signs {
  margin: calc(11 * var(--unit)) -7.7cqw 0;
  position: relative;
}
.signs span {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1.6cqw;
  font-weight: 650;
  font-size: 4.15cqw;
  color: var(--cl-porcelain);
  width: 43%;
  height: 20%;
  padding: 0 2cqw;
}
.signs span:first-of-type {
  background: var(--cl-cherry);
  top: 14%;
  left: 23%;
  transform: rotate(-4deg);
  clip-path: polygon(0 50%, 11% 0, 100% 0, 100% 100%, 11% 100%);
  padding-left: 6%;
}
.signs span:last-of-type {
  background: var(--cl-ocean);
  top: 36%;
  left: 36%;
  transform: rotate(5deg);
  clip-path: polygon(0 0, 89% 0, 100% 50%, 89% 100%, 0 100%);
  padding-right: 6%;
}
.media {
  background: linear-gradient(var(--cl-paper), var(--cl-peach));
}
.photos {
  width: calc(66 * var(--unit));
  margin: calc(7 * var(--unit)) auto 0;
}
.people {
  background: linear-gradient(var(--cl-peach), var(--cl-sky));
}
.people h2 {
  margin-top: calc(3.6 * var(--unit));
  font-size: max(23px, 7 * var(--unit));
}
.party {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: calc(5 * var(--unit)) 2cqw;
  margin-top: calc(10 * var(--unit));
}
.party > span {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  width: 19cqw;
  font-size: 13px;
}
.party svg {
  width: calc(15 * var(--unit));
  filter: drop-shadow(0 3px 0 color-mix(in srgb, var(--cl-plum) 10%, transparent));
}
.small-party > span {
  width: 33cqw;
}
.small-party svg {
  width: calc(21 * var(--unit));
}
footer {
  position: absolute;
  bottom: calc(7px + env(safe-area-inset-bottom));
  left: 7.2cqw;
  right: 6.4cqw;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--cl-ink);
}
.cover footer {
  color: var(--cl-starlight);
}
footer > span,
footer button {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 44px;
}
footer > span {
  font:
    700 15px/1 'Avenir Next',
    sans-serif;
  letter-spacing: -0.04em;
  opacity: 0.85;
}
footer svg {
  width: 21px;
  height: 21px;
}
footer button {
  min-width: 72px;
  justify-content: end;
  gap: 7px;
  font:
    600 13px/1.4 'Avenir Next',
    'PingFang SC',
    sans-serif;
  letter-spacing: 0.02em;
}
@container (aspect-ratio > 3/4) {
  .sunset {
    height: 46cqh;
    object-fit: cover;
  }
  .signs {
    width: min(100cqw, 80cqh);
    align-self: center;
  }
  .evening {
    padding-bottom: calc(var(--bottom) + 16cqh);
  }
  .dawn {
    height: 16cqh;
  }
}
</style>
