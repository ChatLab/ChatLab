<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePreferredReducedMotion } from '@vueuse/core'
import dayjs from 'dayjs'
import type { AnnualReport } from '../useAnnualReport'
import Excerpt from './Excerpt.vue'
const emit = defineEmits<{ select: [id: number]; backToDay: [] }>()

const props = defineProps<{
  report: AnnualReport
  scene: string
  sessionId: string
  rightSpeakerId?: string
  active: boolean
}>()
const { report, scene } = props
const { t } = useI18n()
const motion = usePreferredReducedMotion()
const format = (n: number) => n.toLocaleString(report.language)
const shortDate = (d: Date) => d.toLocaleDateString(report.language, { month: 'long', day: 'numeric' })
const messages = (n: number) => t('browser.sessions.messages', { count: format(n) }, n)
const time = (ts: number) => dayjs.unix(ts).format('HH:mm')
const talk = report.conversation
const elapsed = talk ? Math.floor((talk.endTs - talk.startTs) / 60) : 0
const strokes = scene === 'talk' && talk ? Math.min(talk.count, 48) : 0
const arcs = Array.from({ length: strokes }, (_, i) => {
  const p = i / Math.max(1, strokes - 1)
  return {
    path: `M -18 ${80 + 130 * p} C 122 ${380 - 480 * p} 245 ${-222 + 585 * p} 420 ${148 - 80 * p}`,
    color: `hsl(${7 + p * 44} 100% ${60 + 16 * p}%)`,
  }
})
const replies = report.nightReply
function endLabel(first: number, last: number) {
  if (scene === 'talk' && report.pair.length && dayjs.unix(first).add(1, 'day').isSame(dayjs.unix(last), 'day'))
    return t('browser.report.highlights.nextDay', { time: time(last) })
  return (
    (dayjs.unix(first).isSame(dayjs.unix(last), 'day') ? '' : shortDate(dayjs.unix(last).toDate()) + ' ') + time(last)
  )
}
const places =
  scene === 'seasons'
    ? [
        [0, 2],
        [2, 5],
        [5, 8],
        [8, 11],
        [11, 12],
      ].flatMap(([start, end], id) => {
        const months = report.months.slice(start, end).filter((m) => m.count)
        if (!months.length) return []
        const daily = report.months.slice(start, end).flatMap((m) => m.daily)
        const words = new Set(months.map((m) => m.representative?.word).filter(Boolean))
        const stamp = (m: number) => new Date(report.year, m, 1).toLocaleDateString(report.language, { month: 'short' })
        return [
          {
            id,
            start,
            season: ['winter', 'spring', 'summer', 'autumn', 'winter'][id],
            daily,
            activeDays: daily.filter(Boolean).length,
            range: months
              .filter((_, i) => !i || i === months.length - 1)
              .map((m) => stamp(m.month))
              .join('–'),
            count: months.reduce((n, m) => n + m.count, 0),
            topics: [...words].join(' · '),
          },
        ]
      })
    : []
const selected = ref(0)
const place = computed(() => places[selected.value])
const stopped = ref(false)
function selectSeason(index: number) {
  stopped.value = true
  selected.value = index
}
watch(
  [place, () => props.active],
  ([item, active]) => {
    if (active && item) emit('select', item.id)
  },
  { immediate: true }
)
watch(
  [selected, motion, stopped, () => props.active],
  (_, __, cleanup) => {
    if (selected.value + 1 >= places.length || motion.value === 'reduce' || stopped.value || !props.active) return
    const id = setTimeout(() => selected.value++, selected.value ? 2900 : 3620)
    cleanup(() => clearTimeout(id))
  },
  { immediate: true }
)
</script>

<template>
  <div class="vista" :data-scene="scene" :data-season="place?.season">
    <template v-if="scene === 'seasons'">
      <div :key="place.id" class="intro">
        <span class="dateline">{{ report.year }} · {{ place.range }}</span>
        <h2>
          {{ t('browser.report.seasons.' + place.season) }}
          <span>{{ messages(place.count) }}</span>
        </h2>
      </div>
      <div class="wheel" :data-start="place.start">
        <Transition name="sweep">
          <svg :key="place.id" :data-season="place.season" viewBox="-200 -200 400 400" aria-hidden="true">
            <line
              v-for="(n, i) in place.daily"
              :key="i"
              x1="0"
              y1="-88"
              x2="0"
              :y2="n ? -103 - 88 * Math.sqrt(n / report.peakDay.messageCount) : -91"
              :stroke="n ? 'currentColor' : '#29193a'"
              stroke-width="5.6"
              stroke-linecap="round"
              :opacity="n ? 0.6 + 0.4 * Math.sqrt(n / report.peakDay.messageCount) : 0.1"
              :transform="'rotate(' + (360 * i) / place.daily.length + ')'"
              :style="{ '--angle': i / place.daily.length }"
            />
          </svg>
        </Transition>
        <i18n-t :key="place.id" tag="p" keypath="browser.report.days" :plural="place.activeDays" scope="global">
          <template #days>
            <b>{{ place.activeDays }}</b>
          </template>
        </i18n-t>
      </div>
      <div class="recap">
        <p v-if="place.topics" :key="place.id" class="line-clamp-2">{{ place.topics }}</p>
        <small>{{ t('browser.report.seasonDays') }}</small>
      </div>
      <div class="strip">
        <button
          v-for="(part, i) in places"
          :key="part.id"
          type="button"
          :aria-pressed="i === selected"
          @click="selectSeason(i)"
        >
          <span>
            <i
              v-if="active && selected === i && !stopped && i + 1 < places.length"
              :style="{ animationDuration: i ? '2.9s' : '3.62s' }"
            />
          </span>
          {{ part.range }}
        </button>
      </div>
    </template>
    <template v-else-if="scene === 'talk' && talk">
      <div class="intro">
        <button v-if="report.mergeTalk" type="button" class="to-day" @click="emit('backToDay')">
          <UIcon name="i-lucide-arrow-left" />
          {{ t('browser.report.highlights.backToDay') }}
        </button>
        <span class="chapter-label dateline">
          {{ shortDate(dayjs.unix(talk.startTs).toDate()) }} · {{ time(talk.startTs) }} —
          {{ endLabel(talk.startTs, talk.endTs) }}
        </span>
        <h2 class="chapter-title">{{ t('browser.report.longestTalk') }}</h2>
      </div>
      <div class="elapsed">
        <template v-if="elapsed >= 60">
          <b>{{ format(Math.floor(elapsed / 60)) }}</b>
          {{ t('browser.report.hours', Math.floor(elapsed / 60)) }}
        </template>
        <template v-if="elapsed % 60">
          <b>{{ elapsed % 60 }}</b>
          {{ t('browser.report.minutes', elapsed % 60) }}
        </template>
      </div>
      <svg class="interval" viewBox="-10 0 420 264" aria-hidden="true" fill="none">
        <path
          v-for="(arc, i) in arcs"
          :key="i"
          :d="arc.path"
          :stroke="arc.color"
          stroke-width="1.6"
          stroke-linecap="round"
          :style="{ '--i': i }"
        />
      </svg>
      <div class="caption chapter-detail">
        <Excerpt
          :segment="report.pair.length === 2"
          :session-id="sessionId"
          :right-speaker-id="rightSpeakerId"
          :range="{ startTs: talk.startTs, endTs: talk.endTs }"
        >
          <p>{{ t('browser.report.exchange', { count: format(talk.count) }, talk.count) }}</p>
          <small>{{ t('browser.report.pause') }}</small>
        </Excerpt>
      </div>
    </template>
    <template v-else-if="scene === 'hush' && replies">
      <div class="intro">
        <span class="chapter-label dateline">{{ shortDate(dayjs.unix(replies[0]).toDate()) }}</span>
        <h2 class="chapter-title">{{ t('browser.report.beforeSleep') }}</h2>
      </div>
      <div class="reply">
        <b class="sr-only">{{ t('browser.report.sleep') }}</b>
        <time>{{ time(replies[0]) }}</time>
        <time>{{ endLabel(replies[0], replies[1]) }}</time>
      </div>
      <p class="chapter-detail">{{ t('browser.report.reply') }}</p>
    </template>
  </div>
</template>
<style scoped>
.vista {
  position: absolute;
  inset: max(var(--top), 10%) 0 max(var(--bottom), 9%);
  margin: auto;
  width: var(--measure);
  display: flex;
  flex-direction: column;
  line-height: 1.38;
  text-align: left;
}
.dateline {
  display: block;
  color: var(--accent);
  font-size: var(--note);
  font-weight: 650;
  letter-spacing: 0.03em;
  margin-bottom: 0.58em;
}
h2 {
  font-size: var(--headline);
  line-height: 1.25;
  letter-spacing: -0.035em;
  font-weight: 750;
}
h2 span {
  display: block;
  color: var(--tone);
  font-size: 1.35em;
  margin-top: 0.12em;
  font-weight: 800;
}
small {
  display: block;
  color: var(--muted);
  font-size: var(--note);
  margin-top: 0.54em;
}
[data-season='winter'] {
  --tone: #3152bd;
}
[data-season='spring'] {
  --tone: #bb3067;
}
[data-season='summer'] {
  --tone: #007973;
}
[data-season='autumn'] {
  --tone: #bd4515;
}
[data-scene='seasons'] .dateline {
  color: var(--tone);
}
.wheel {
  min-height: 0;
  flex: 1;
  position: relative;
  display: grid;
  place-items: center;
  margin-block: 1.1cqh;
}
.wheel svg {
  position: absolute;
  width: 113%;
  height: 100%;
  color: var(--tone);
}
.wheel p {
  font-weight: 650;
  font-size: 1.15em;
}
.wheel b {
  font: 830 var(--figure)/1 system-ui;
  letter-spacing: -0.055em;
}
.recap {
  text-align: right;
}
.recap p {
  font-size: 1.32em;
  font-weight: 700;
}
.strip {
  display: flex;
  gap: 0.45em;
  margin-top: 2.6cqh;
}
.strip button {
  min-width: 0;
  flex: 1;
  white-space: nowrap;
  cursor: pointer;
  font-size: clamp(10px, 3 * var(--u), 14px);
  min-height: 44px;
  color: var(--muted);
}
.strip [aria-pressed='true'] {
  font-weight: 750;
  color: var(--tone);
}
.strip span {
  display: block;
  height: 4px;
  border-radius: 5px;
  overflow: hidden;
  margin: 0 auto 0.7em;
  background: #24123224;
}
.strip i,
.strip [aria-pressed='true'] span:empty {
  display: block;
  height: 4px;
  background: var(--tone);
  transform-origin: left;
}
.elapsed {
  margin: 3cqh 0 0;
  font-weight: 650;
}
.to-day {
  display: flex;
  align-items: center;
  gap: 0.4em;
  min-height: 44px;
  margin-bottom: 1cqh;
  font-size: var(--note);
  cursor: pointer;
}
.elapsed b {
  font: 820 calc(var(--figure) * 1.4)/1 system-ui;
  letter-spacing: -0.06em;
  color: #ffda83;
  margin-right: 0.05em;
}
.elapsed b + b {
  margin-left: 0.2em;
}
.interval {
  width: 114%;
  margin-inline: -7%;
  min-height: 0;
  flex: 1;
  overflow: visible;
}
.caption {
  text-align: right;
  max-height: 50%;
  overflow: auto;
  scrollbar-width: none;
}
.caption p,
.vista > p {
  font-size: 1.22em;
  font-weight: 650;
  text-wrap: pretty;
}
.caption :deep(button) {
  margin: 0.65em 0 0 auto;
  padding-inline: 0;
}
.caption:has([aria-expanded='true']) {
  text-align: left;
  background: #211532b8;
  padding: 0.6em 1em;
  border-radius: 20px;
}
.reply {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding-block: 6cqh;
}
.reply time {
  font: 710 clamp(16px, 5 * var(--u), 26px)/1.12 system-ui;
  letter-spacing: -0.02em;
  align-self: flex-start;
  background: #aca4ff38;
  padding: 0.68em 1.05em;
  border-radius: 1.6em 1.6em 1.6em 0.15em;
}
.reply time:last-child {
  align-self: flex-end;
  background: #ffe4a2;
  color: #201e3a;
  border-radius: 1.6em 1.6em 0.15em 1.6em;
}
.vista > p {
  text-align: right;
  font-size: var(--note);
  font-weight: 500;
  color: var(--muted);
}
@container (height<690px) {
  .vista {
    inset-block: var(--top) var(--bottom);
  }
  .strip {
    margin-top: 1cqh;
  }
  .reply {
    padding-block: 3cqh;
  }
}
@container (width >= 520px) and (height < 540px) {
  .vista:not([data-scene='hush']) {
    width: 86%;
    display: grid;
    grid-template-columns: 46% 50%;
    column-gap: 4%;
    align-content: center;
  }
  .intro,
  .strip,
  .recap,
  .caption,
  .elapsed {
    grid-column: 1;
  }
  .recap {
    margin-block: 2cqh;
    text-align: left;
  }
  .strip {
    margin-top: 0;
  }
  .wheel,
  .interval {
    grid-area: 1/2/4/3;
    height: calc(100cqh - var(--top) - var(--bottom));
    margin: 0;
  }
  .wheel svg,
  .interval {
    width: 100%;
  }
  .caption {
    text-align: left;
    max-height: 30cqh;
    margin-top: 1cqh;
  }
  .caption p {
    font-size: 1em;
  }
  .caption :deep(button) {
    margin: 0;
  }
  .elapsed {
    margin-top: 1.5cqh;
  }
  .elapsed b {
    font-size: 10cqh;
  }
  .vista[data-scene='hush'] {
    width: 86%;
  }
  .reply {
    padding: 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  [data-scene='seasons'] :is(.intro, .wheel p, .recap p) {
    animation: settle 0.44s ease-out backwards;
  }
  @keyframes settle {
    from {
      opacity: 0.25;
      translate: 0 5px;
    }
  }
  /* Sweep by angle so seasons of unequal length meet at the same point. */
  .wheel line {
    --delay: calc(var(--angle) * 0.72s);
    animation: open 0.54s var(--delay) ease-out backwards;
    stroke-dasharray: 110;
  }
  .sweep-leave-active {
    transition: opacity 1.12s ease-in;
  }
  .sweep-leave-active line {
    transition: opacity 0.38s var(--delay) ease-out;
  }
  .sweep-leave-to,
  .sweep-leave-to line {
    opacity: 0;
  }
  .strip i {
    animation: progress linear backwards;
  }
  .interval path {
    animation: draw 0.92s calc(0.4s + var(--i) * 0.012s) ease-in-out backwards;
    stroke-dasharray: 780;
  }
  .elapsed,
  .reply time {
    animation: arrive 0.64s 0.65s ease-out backwards;
  }
  .reply time:last-child {
    animation-delay: 1.32s;
  }
  @keyframes open {
    from {
      stroke-dashoffset: 110;
      opacity: 0;
    }
  }
  @keyframes draw {
    from {
      stroke-dashoffset: 780;
    }
  }
  @keyframes progress {
    from {
      transform: scaleX(0);
    }
  }
  @keyframes arrive {
    from {
      opacity: 0;
      translate: 0 10px;
    }
  }
}
</style>
