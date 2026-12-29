<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const AchievementMedal = defineAsyncComponent(() => import('../../achievements/AchievementMedal.vue'))
const { report, history, thousandDay } = defineProps<{
  report: AnnualReport
  history: NonNullable<AnnualReport['history']>
  thousandDay: string
}>()
const { t } = useI18n()
const { year, language } = report
const { years, recorded, activeDays: days, previous } = history
const format = (n: number) => n.toLocaleString(language)
const messages = (count: number) => t('browser.sessions.messages', { count: format(count) }, count)
const sayDays = (n: number) => t('browser.report.days', { days: format(n) }, n)
const milestone = computed(() =>
  dayjs(thousandDay).toDate().toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' })
)
const first = years[0].year
const chosen = ref(year)
const current = computed(() => years[chosen.value - first])

// The duration is the itinerary agreed in chapter III, not elapsed time in the novel.
const around = days >= 80
const unit = around ? 80 : 7
const count = Math.floor(days / unit)
const remainder = days % unit
const line = around
  ? remainder
    ? 'browser.report.history.laps'
    : 'browser.report.history.round'
  : remainder
    ? 'browser.report.history.weeks'
    : 'browser.report.history.exactWeeks'

function detail(item: typeof current.value) {
  return (
    item.year +
    ' · ' +
    (item.activeDays
      ? sayDays(item.activeDays) + ' · ' + messages(item.messageCount)
      : t('browser.report.history.empty'))
  )
}

// Keep every target within reach even for imports spanning several decades.
const end = ref(year)
const rows = 10
function choose(y: number) {
  if (y < first || y > year) return
  chosen.value = y
  if (y > end.value) end.value = y
  if (y < end.value - rows + 1) end.value = y + rows - 1
}

// Geometry shared by the data points, the light trail and its touch area.
const xAxis = [57, 247, 385, 387]
const heights = (p: number) => [102 + 266 * p, 64 + 188 * p, 61 + 94 * p, 12 + 109 * p]
function curve(ys: number[], reverse = false) {
  const points = ys.map((y, i) => xAxis[i] + ' ' + y)
  if (reverse) points.reverse()
  return points[0] + 'C' + points.slice(1).join(' ')
}
function sample(axis: number[], t: number) {
  const a = 1 - t
  return a * a * a * axis[0] + 3 * a * a * t * axis[1] + 3 * a * t * t * axis[2] + t * t * t * axis[3]
}

const tracks = computed(() => {
  const visible = years.slice(Math.max(0, end.value - first + 1 - rows), end.value - first + 1).reverse()
  return visible.map((item, index) => {
    // Keep touch regions edge to edge as the years converge toward the horizon.
    const step = 1 / (visible.length - 0.44)
    const progress = (index + 0.28) * step
    const axis = heights(progress)
    const padding = Math.min(0.5 * step, 0.12)
    const hit = 'M' + curve(heights(progress - padding)) + 'L' + curve(heights(progress + padding), true) + 'Z'
    const n = item.activeDays
    // Stagger dense years across a narrow band, keeping one point per day.
    const lanes = Math.ceil(n / 92)
    let lights = ''
    for (let k = 0; k < n; k++) {
      const t = (k + 0.32) / n
      const x = sample(xAxis, t)
      const depth = 1 - 0.63 * t
      const offset = ((k % lanes) - (lanes - 1) / 2) * 3.8 * depth
      const h = sample(axis, t) + offset
      const d = depth * (n > 92 ? 2.84 : n > 10 ? 4.6 : 6)
      const w = d.toFixed(2)
      lights += 'M' + (x - d / 2).toFixed(1) + ' ' + (h - d / 2).toFixed(1) + 'h' + w + 'v' + w + 'h-' + w + 'z'
    }
    return { item, path: 'M' + curve(axis), y: axis[0], lights, hit }
  })
})
</script>
<template>
  <div class="earth" :class="{ foreign: !language.startsWith('zh') }">
    <i class="orbital-sun" aria-hidden="true" />
    <header>
      <p class="extent">
        {{ first }} — {{ year }}
        <small v-if="recorded < years.length">· {{ t('browser.report.history.recorded', { years: recorded }) }}</small>
      </p>
      <template v-if="thousandDay">
        <h2>{{ milestone }}</h2>
        <i18n-t keypath="browser.report.history.thousand" scope="global" tag="p" class="highlight">
          <template #count>
            <strong>{{ format(1000) }}</strong>
          </template>
        </i18n-t>
        <div class="medal">
          <AchievementMedal id="C015" />
          {{ t('browser.report.history.medal') }}
        </div>
      </template>
      <template v-else-if="previous">
        <h2>{{ t('browser.report.history.title') }}</h2>
        <i18n-t keypath="browser.report.history.surpassed" scope="global" tag="p" class="highlight">
          <template #year>{{ year }}</template>
          <template #count>
            <strong>{{ format(report.total) }}</strong>
          </template>
        </i18n-t>
        <p class="past">{{ year - 5 }} — {{ year - 1 }} · {{ messages(previous) }}</p>
      </template>
      <template v-else>
        <h2>{{ t('browser.report.history.total') }}</h2>
        <i18n-t keypath="browser.report.days" scope="global" tag="p" class="number" :plural="days">
          <template #days>
            <strong :class="{ wide: days > 999 }">{{ format(days) }}</strong>
          </template>
        </i18n-t>
        <p v-if="count" class="measure">
          {{ t(around ? 'browser.report.history.journey' : 'browser.report.history.together') }}
          <br />
          <i18n-t :keypath="line" scope="global" :plural="count">
            <template #n>
              <b>{{ count }}</b>
            </template>
            <template #days>
              <b>{{ language === 'en-US' ? sayDays(remainder) : remainder }}</b>
            </template>
          </i18n-t>
        </p>
      </template>
    </header>
    <div class="orbits">
      <svg viewBox="0 0 400 400" preserveAspectRatio="none" aria-hidden="true">
        <g
          v-for="({ item, path, lights, hit }, i) in tracks"
          :key="item.year"
          :class="{ bright: chosen === item.year }"
          :style="{ '--i': i }"
        >
          <g v-if="lights" class="stream">
            <path class="wake" :d="path" stroke="currentColor" fill="none" />
            <path class="days" :d="lights" fill="currentColor" />
            <path
              v-if="chosen === item.year"
              class="spark"
              :d="path"
              pathLength="1"
              stroke-dasharray=".06 1"
              stroke="#fff9d5"
              fill="none"
              stroke-width="3"
              stroke-linecap="round"
            />
          </g>
          <path class="hit" :d="hit" fill="transparent" @click="choose(item.year)" />
        </g>
      </svg>
      <button
        v-for="({ item, y }, i) in tracks"
        :key="item.year"
        class="tag"
        type="button"
        :aria-label="detail(item)"
        :aria-pressed="chosen === item.year"
        :style="{ top: y / 4 + '%', '--i': i }"
        :class="{ empty: !item.activeDays }"
        @click="choose(item.year)"
      >
        {{ item.year }}
      </button>
    </div>
    <footer>
      <p>{{ t('browser.report.history.dot') }} · {{ t('browser.report.history.pick') }}</p>
      <div class="selected" :class="{ expand: years.length > rows }">
        <button
          type="button"
          :aria-disabled="chosen === first"
          :aria-label="String(chosen - 1)"
          @click="choose(chosen - 1)"
        >
          <UIcon name="i-lucide-chevron-left" />
        </button>
        <b :key="chosen">{{ chosen }}</b>
        <button
          type="button"
          :aria-disabled="chosen === year"
          :aria-label="String(chosen + 1)"
          @click="choose(chosen + 1)"
        >
          <UIcon name="i-lucide-chevron-right" />
        </button>
      </div>
      <p aria-live="polite" aria-atomic="true">
        <span class="sr-only">{{ chosen }}</span>
        <template v-if="current.activeDays">
          {{ sayDays(current.activeDays) }} · {{ messages(current.messageCount) }}
        </template>
        <template v-else>{{ t('browser.report.history.empty') }}</template>
      </p>
    </footer>
  </div>
</template>
<style scoped>
.earth {
  --gold: #ffe29a;
  --figures: 'Bodoni 72', 'Times New Roman', var(--serif);
  width: min(92cqw, 104 * var(--u));
  height: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr auto;
  line-height: 1.21;
  text-align: left;
  font-family: var(--serif);
  font-size: var(--note);
  text-shadow:
    0 1px 4px #00172b,
    0 0 13px #00364d;
}
.orbital-sun {
  pointer-events: none;
  position: absolute;
  left: 89%;
  top: calc(26cqh - var(--top) + 10px);
  translate: -50% -50%;
  width: 11px;
  aspect-ratio: 1;
  background: #fffef5;
  border-radius: 50%;
  box-shadow:
    0 0 8px 5px #fffad5,
    0 0 23px 16px #ffae5b8a,
    0 0 55px 24px #ffdfac48;
}
header,
footer {
  padding-inline: 2cqw;
  position: relative;
  z-index: 1;
  pointer-events: none;
}
.extent {
  font: italic 1.12em/1.24 var(--figures);
  letter-spacing: 0.045em;
}
.extent small {
  font-size: 0.74em;
}
h2 {
  font-size: clamp(19px, 6.2 * var(--u), 33px);
  font-weight: 500;
  margin-top: 0.32em;
  letter-spacing: 0.08em;
}
.number {
  font-family: var(--figures);
  font-size: clamp(34px, 13.5 * var(--u), 63px);
  display: flex;
  align-items: center;
  gap: 0.1em;
  line-height: 0.96;
  color: var(--gold);
  margin-block: 0.1em 0;
  letter-spacing: -0.025em;
}
.number strong,
.selected b,
.highlight strong {
  font: italic 400 2.25em/0.94 var(--figures);
  letter-spacing: -0.08em;
  color: var(--gold);
  padding-right: 0.13em;
  text-shadow: none;
  background: linear-gradient(#fff9ca 13%, #ffb85f);
  background-clip: text;
  -webkit-text-fill-color: transparent;
  filter: drop-shadow(0 0 6px #ffa02945);
}
.number .wide {
  font-size: 1.72em;
}
.foreign .number {
  font-size: clamp(30px, 10.7 * var(--u), 54px);
}
.measure {
  text-shadow:
    0 1px 3px #021c2e,
    0 0 8px #001b32,
    0 0 13px #001223;
  white-space: pre-line;
  font-size: 1.08em;
  line-height: 1.42;
}
.measure b {
  font: italic 500 1.42em/1 var(--figures);
  color: var(--gold);
}
.highlight {
  margin: 0.3em 0;
  font-size: 1.28em;
  line-height: 1.5;
  text-wrap: balance;
  white-space: pre-line;
}
.highlight strong {
  vertical-align: -0.06em;
  padding-inline: 0.05em;
  letter-spacing: -0.04em;
}
.past,
.medal {
  color: var(--gold);
}
.medal {
  display: flex;
  align-items: center;
  gap: 0.55em;
  --medal-size: clamp(30px, 6cqh, 56px);
}
.orbits {
  position: relative;
  min-height: 0;
  margin-top: -2cqh;
  margin-bottom: -5cqh;
  isolation: isolate;
}
.orbits svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  color: #befeff;
}
.orbits .bright {
  color: #fff3bf;
}
.stream {
  pointer-events: none;
}
.hit {
  pointer-events: fill;
  cursor: pointer;
}
.days {
  filter: drop-shadow(0 0 2px #05e9ff) drop-shadow(0 0 6px #00d5f39f);
}
.wake {
  opacity: 0.12;
  stroke-width: 1;
}
.bright .wake {
  stroke-width: 4;
  opacity: 0.39;
  filter: blur(2px);
}
.bright .days {
  stroke: #fff4b3;
  stroke-width: 0.2;
  filter: drop-shadow(0 0 3px #ff841a) drop-shadow(0 0 7px #ffbc19);
}
.spark {
  opacity: 0;
}
.tag {
  position: absolute;
  left: 0;
  translate: 0 -50%;
  width: 14%;
  min-height: 27px;
  height: 7%;
  padding: 0 0.32em 0 0;
  text-align: right;
  font: italic 500 clamp(13px, 4.4 * var(--u), 22px)/1 var(--figures);
  cursor: pointer;
  color: #ecffff;
}
.tag.empty {
  opacity: 0.66;
}
.tag[aria-pressed='true'] {
  color: var(--gold);
  font-weight: bold;
  text-shadow:
    0 1px 3px #000,
    0 0 10px #ffca5e;
}
footer {
  justify-self: end;
  text-align: right;
  position: relative;
  padding-top: 1em;
}
footer p:first-child {
  padding-bottom: 0.54em;
  font-size: 0.94em;
  border-image: linear-gradient(90deg, transparent, #ffe193, transparent) 1;
  border-bottom: 1px solid;
}
.selected {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}
.selected b {
  font-size: clamp(44px, 15 * var(--u), 75px);
  line-height: 1.13;
}
.selected button {
  display: grid;
  place-items: center;
  cursor: pointer;
  pointer-events: auto;
  width: 44px;
  height: 44px;
}
.selected button[aria-disabled='true'] {
  opacity: 0.4;
  cursor: initial;
}
footer p:last-child {
  font-size: 1.27em;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
}
.foreign h2 {
  letter-spacing: 0;
}
.foreign .measure,
.foreign footer p:first-child {
  font-size: 0.95em;
}
.foreign footer p:last-child {
  font-size: 1.05em;
}
@container (height>=720px) {
  .selected:not(.expand) button {
    display: none;
  }
}
@container (height<690px) {
  .earth {
    width: 100%;
  }
  .extent {
    font-size: 1em;
  }
  h2 {
    font-size: 17px;
    margin-top: 0.15em;
  }
  .number,
  .foreign .number {
    font-size: 8.4cqh;
  }
  .number strong {
    font-size: 1.7em;
  }
  .number .wide {
    font-size: 1.5em;
  }
  .measure {
    font-size: 1em;
  }
  .orbits {
    margin: 0 0 -1cqh;
  }
  .tag {
    min-height: 16px;
  }
  .selected b {
    font-size: 37px;
  }
  footer {
    padding-top: 0;
  }
  footer p:first-child {
    padding-bottom: 0.2em;
    font-size: 12px;
  }
  footer p:last-child {
    font-size: 1.1em;
  }
}
@container (width>=520px) and (height<590px) {
  .earth {
    width: 100%;
    grid-template-columns: minmax(0, 4fr) minmax(0, 5fr);
    grid-template-rows: 1fr auto;
    align-items: center;
  }
  header,
  footer {
    padding: 0;
  }
  .number,
  .foreign .number {
    font-size: clamp(26px, 8cqh, 40px);
  }
  .highlight,
  .measure {
    font-size: 1em;
  }
  .orbits {
    grid-area: 1/2/3/3;
    align-self: stretch;
    margin: 0;
  }
  footer {
    text-align: left;
    justify-self: start;
  }
  footer p:first-child {
    font-size: 11px;
  }
  .selected {
    justify-content: start;
  }
  .orbital-sun {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .earth header,
  .extent,
  .number,
  .measure,
  .highlight,
  footer {
    animation: reveal 0.76s 0.28s ease-out backwards;
  }
  .number,
  .highlight {
    animation-delay: 0.46s;
  }
  .measure {
    animation-delay: 0.74s;
  }
  .orbits svg {
    animation: turn 1.7s 0.34s cubic-bezier(0.2, 0.67, 0.18, 1) backwards;
    transform-origin: 95% 5%;
  }
  .stream {
    animation: trace 1.15s calc(0.6s + var(--i) * 65ms) cubic-bezier(0.46, 0.04, 0.22, 1) backwards;
  }
  .tag {
    animation: reveal 0.6s calc(0.84s + var(--i) * 65ms) ease-out backwards;
    transition:
      color 0.3s,
      scale 0.3s;
  }
  .tag[aria-pressed='true'] {
    scale: 1.08;
  }
  .spark {
    animation: tail 1.3s ease-out;
    filter: drop-shadow(0 0 5px #ffcb32);
  }
  footer {
    animation-delay: 1.22s;
  }
  .selected b {
    animation: reveal 0.48s ease-out;
  }
  @keyframes reveal {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  @keyframes turn {
    from {
      transform: rotate(-8deg) scale(0.72);
    }
  }
  @keyframes trace {
    from {
      opacity: 0;
      clip-path: inset(0 0 0 100%);
    }
    to {
      clip-path: inset(0);
    }
  }
  @keyframes tail {
    from {
      opacity: 0;
      stroke-dashoffset: 0.06;
    }
    22%,
    65% {
      opacity: 1;
    }
    to {
      opacity: 0;
      stroke-dashoffset: -1;
    }
  }
}
</style>
