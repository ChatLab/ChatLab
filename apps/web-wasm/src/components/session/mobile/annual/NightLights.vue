<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
const emit = defineEmits<{ select: [index: number] }>()
const AchievementMedal = defineAsyncComponent(() => import('../../achievements/AchievementMedal.vue'))
const { report, greetingAward } = defineProps<{ report: AnnualReport; greetingAward: boolean }>()
const { t } = useI18n()
const { year, language, months, pair } = report
const format = (n: number) => n.toLocaleString(language)
const monthNames = months.map(({ month }) => new Date(year, month, 1).toLocaleDateString(language, { month: 'short' }))
const date = (month: number, day: number) =>
  new Date(year, month, day).toLocaleDateString(language, { month: 'short', day: 'numeric' })
const hasMorning = pair.length === 2 && report.mutualMornings.some((m) => m.length)
const hasNight = pair.length === 2 && report.mutualNights.some((m) => m.length)
const morning = ref(hasMorning)
const mutual = computed(() => morning.value || hasNight)
const switchPeriod = hasMorning && (hasNight || report.lateDays.some((m) => m.length))
const nights = computed(() =>
  morning.value ? report.mutualMornings : hasNight ? report.mutualNights : report.lateDays
)
const total = computed(() => nights.value.reduce((n, m) => n + m.length, 0))
const firstKey = computed(() => (morning.value ? 'morningFirst' : 'nightFirst'))
const ties = computed(() => total.value - pair.reduce((n, p) => n + p[firstKey.value], 0))
const both = report.bothGreetings ? new Date(report.bothGreetings + 'T00:00:00') : undefined
const chosen = ref(-1)
const selected = computed(() => {
  if (chosen.value >= 0) return chosen.value
  if (morning.value && both) return both.getMonth()
  return nights.value.reduce((best, m, i) => (m.length > nights.value[best].length ? i : best), 0)
})
const lit = computed(() => nights.value[selected.value])
const rule = computed(() =>
  t(
    morning.value
      ? 'browser.report.exchangeStats.morningRule'
      : hasNight
        ? 'browser.report.exchangeStats.eveningRule'
        : 'browser.report.lights.hours'
  )
)
const first = computed(() => {
  if (morning.value && both && chosen.value < 0)
    return t('browser.report.exchangeStats.both', { date: date(both.getMonth(), both.getDate()) })
  if (!lit.value.length) return rule.value
  return t(
    morning.value
      ? 'browser.report.exchangeStats.firstMorning'
      : hasNight
        ? 'browser.report.firstNight'
        : 'browser.report.lights.first',
    { date: date(selected.value, lit.value[0]) }
  )
})
function tally(i: number) {
  const month = monthNames[i],
    count = nights.value[i].length
  if (morning.value) return month + ' · ' + t('browser.report.exchangeStats.litMornings', { count }, count)
  return t(hasNight ? 'browser.report.lights.nights' : 'browser.report.lights.count', { month, count }, count)
}
function changePeriod(am: boolean) {
  morning.value = am
  emit('select', am ? 0 : 1)
}
function move(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  chosen.value = (selected.value + (e.key === 'ArrowLeft' ? 11 : 1)) % 12
  ;(e.currentTarget as HTMLElement).querySelectorAll('button')[chosen.value].focus({ preventScroll: true })
}
// Short broken strokes converge toward the far shore. Their center follows the selected month.
const glints = Array.from({ length: 56 }, (_, i) => {
  const y = i * 1.74
  const x = 50 + Math.sin(i * 1.8) * 11 + Math.cos(i * 0.47) * 6
  const r = (35 - 0.29 * y) * (0.7 + Math.sin(i * 3.5) * 0.28)
  return `M${x - r} ${y}l${r * 0.9} .65 ${r * 0.83} -.7`
})
</script>
<template>
  <div class="lights" :class="{ dawn: morning, mutual, foreign: !language.startsWith('zh'), many: total >= 100 }">
    <div class="sky" aria-hidden="true" />
    <div class="sea" aria-hidden="true">
      <div class="water">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          :style="{ left: ((selected + 0.5) / 12) * 100 + '%', opacity: lit.length ? 1 : 0 }"
        >
          <path
            v-for="(d, i) in glints"
            :key="i"
            :d="d"
            :opacity="(1 - i / 68) * (0.88 + 0.23 * Math.cos(i))"
            :stroke-width="1.2 + 0.67 * Math.sin(i * 0.8)"
          />
        </svg>
      </div>
    </div>
    <header>
      <div v-if="switchPeriod" class="periods">
        <button type="button" :aria-pressed="morning" @click="changePeriod(true)">
          {{ t('browser.report.exchangeStats.morning') }}
        </button>
        <button type="button" :aria-pressed="!morning" @click="changePeriod(false)">
          {{ t(hasNight ? 'browser.report.sleep' : 'browser.report.exchangeStats.late') }}
        </button>
      </div>
      <h2 aria-live="polite">
        <span>
          <strong>{{ format(total) }}</strong>
          {{ t(!morning && hasNight ? 'browser.report.nights' : 'browser.report.lateDates', total) }}
        </span>
        {{
          t(
            morning
              ? 'browser.report.exchangeStats.mutualMorning'
              : hasNight
                ? 'browser.report.mutual'
                : 'browser.report.lights.afterDark'
          )
        }}
      </h2>
      <p v-if="mutual && ties === total">{{ t('browser.report.exchangeStats.sameTime') }}</p>
      <div v-else-if="mutual" class="starters">
        <span v-for="p in pair" :key="p.memberId">
          <b class="truncate" :title="p.name">{{ p.name }}</b>
          {{ t('browser.report.exchangeStats.saidFirst', { count: format(p[firstKey]) }, p[firstKey]) }}
        </span>
        <small v-if="ties">{{ t('browser.report.exchangeStats.unclear', { count: format(ties) }, ties) }}</small>
      </div>
      <p v-if="!mutual || lit.length">{{ rule }}</p>
    </header>
    <div class="chart">
      <div class="nights" @keydown="move">
        <button
          v-for="(entries, i) in nights"
          :key="i"
          type="button"
          :aria-pressed="selected === i"
          :aria-label="tally(i)"
          @click="chosen = i"
        >
          <span :key="Number(morning)">
            <i
              v-for="day in entries"
              :key="day"
              :style="{
                '--delay': day * 12 + i * 54 + 'ms',
                bottom: ((day - 0.5) / months[i].daily.length) * 100 + '%',
              }"
            />
          </span>
          {{ i + 1 }}
        </button>
      </div>
      <p>{{ t(morning ? 'browser.report.exchangeStats.selectMorning' : 'browser.report.selectNight') }}</p>
    </div>
    <footer aria-live="polite">
      <b>{{ lit.length ? tally(selected) : t('browser.report.lights.off', { month: monthNames[selected] }) }}</b>
      <div v-if="mutual || lit.length">
        <AchievementMedal
          v-if="morning && both && chosen < 0 && greetingAward"
          id="M022"
          class="medal"
          :title="t('browser.report.badges.M022')"
        />
        {{ first }}
      </div>
    </footer>
  </div>
</template>
<style scoped>
.lights {
  --water: min(38cqh, 26cqh + 72px, 390px);
  --moon: min(100cqw, 46cqh, 550px);
  position: absolute;
  inset: 0;
  margin: auto;
  width: var(--measure);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) calc(var(--water) - var(--bottom) + 6px);
  padding-block: max(calc(var(--top) - 10px), 9cqh) calc(var(--bottom) - 6px);
  color: #ffeccd;
  font-family: var(--serif);
  line-height: 1.35;
}
.sky,
.sea {
  position: absolute;
  left: 50%;
  translate: -50% 0;
  width: 100cqw;
  pointer-events: none;
  background: #00172e url('./moonlit-sea.webp') no-repeat;
  z-index: -1;
}
.sky {
  inset-block: 0 15%;
  background-size: var(--moon) auto;
  background-position: 100% top;
  mask-image: linear-gradient(
    to bottom,
    transparent,
    #000 calc(var(--top) + 30px),
    #000 min(62%, var(--moon)),
    transparent min(90%, 1.46 * var(--moon))
  );
}
.sea {
  bottom: 0;
  height: calc(var(--water) * 1.25);
  background-position: 50% bottom;
  background-size: 100% 268%;
  mask-image: linear-gradient(transparent, #000 17%);
  overflow: hidden;
}
.sea::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(transparent 0 40%, #00152fbb 65%, #01112455);
}
.water {
  position: absolute;
  inset: 23% 0 44%;
  width: var(--measure);
  margin: auto;
}
.water svg {
  width: 31%;
  height: 100%;
  position: absolute;
  translate: -50% 0;
  stroke: #ffda83;
  fill: none;
  mix-blend-mode: screen;
  filter: drop-shadow(0 0 4px #ffac3b);
}
.sky::after {
  content: '';
  position: absolute;
  inset: 0;
  opacity: 0;
  background:
    radial-gradient(circle calc(0.53 * var(--moon)) at 100% 0, #fff8dc, #ffd787 83%, #f8916b 93%, transparent 94%),
    radial-gradient(ellipse 82% 99% at 100% 18%, #ee965d99, transparent 74%),
    linear-gradient(165deg, #283e69, #324478 57%, #984e57 86%);
}
.dawn .sky::after {
  opacity: 1;
}
.dawn .sea {
  filter: hue-rotate(17deg) saturate(0.84);
}
.dawn .sea::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(#f58752cc, transparent 62%);
  mix-blend-mode: screen;
}
header {
  text-align: left;
  text-shadow: 0 1px 9px #00152f;
}
h2 {
  font-weight: 620;
  font-size: clamp(23px, 9 * var(--u), 46px);
  line-height: 1.23;
  letter-spacing: -0.04em;
  text-wrap: balance;
}
h2 span {
  display: block;
  line-height: 0.93;
  font-size: 1.23em;
  letter-spacing: -0.01em;
  margin-bottom: 1.3cqh;
}
strong {
  display: inline-block;
  margin-left: -0.04em;
  margin-right: 0.11em;
  font:
    normal min(37 * var(--u), 17cqh) / 0.84 'Bodoni 72',
    'Times New Roman',
    var(--serif);
  letter-spacing: -0.065em;
  font-variant-numeric: lining-nums;
}
.many strong,
.mutual strong,
.foreign strong {
  font-size: min(30 * var(--u), 13.8cqh);
}
.foreign h2,
.mutual h2 {
  font-size: clamp(20px, 7.8 * var(--u), 36px);
}
.foreign h2 span,
.mutual h2 span {
  font-size: 0.96em;
}
p,
.starters {
  font-size: var(--note);
  margin-top: 1.2cqh;
}
.periods,
.starters {
  display: flex;
  align-items: baseline;
  column-gap: 1.2em;
  flex-wrap: wrap;
  font-family: system-ui, sans-serif;
}
.starters span {
  min-width: 0;
  width: 45%;
  display: flex;
  gap: 0.28em;
  align-items: baseline;
  white-space: nowrap;
}
.starters b {
  min-width: 0;
  font-weight: 800;
  color: #ffc477;
}
.periods {
  margin-bottom: 1cqh;
}
button {
  cursor: pointer;
}
.periods button {
  font-size: var(--note);
  font-weight: 600;
  min-height: 39px;
  color: #e0e7ff;
  border-bottom: 1px solid transparent;
}
.periods [aria-pressed='true'] {
  border-color: currentColor;
  color: #ffcf7a;
}
.chart {
  display: flex;
  flex-direction: column;
  margin: 3.4cqh 0 1.5cqh;
}
.nights {
  display: flex;
  flex: 1;
  margin-inline: -2%;
}
.nights button {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 1.4cqh;
  font: 500 clamp(14px, 4.7 * var(--u), 24px)/1 var(--serif);
  color: inherit;
}
.nights button:focus-visible {
  outline: 1px dashed #ffde93;
  outline-offset: -1px;
  border-radius: 10px;
}
.nights span {
  position: relative;
  flex: 1;
  width: 100%;
  container-type: size;
}
.nights i {
  position: absolute;
  left: 50%;
  translate: -50% 50%;
  width: clamp(2px, 2.25cqh, 5px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: #ffefd4;
  box-shadow:
    0 0 0.8em #ffdd9fcc,
    0 0 0.25em #ffd6a366;
}
.nights [aria-pressed='true'] {
  font-weight: 800;
  color: #fff8dd;
  text-shadow: 0 0 0.5em #ff9f17;
}
.nights [aria-pressed='true'] i {
  width: clamp(2px, 2.55cqh, 7px);
  box-shadow:
    0 0 4px #ffc058,
    0 0 8px #ffbd5f,
    0 0 16px 1px #ff7815;
  background: #fff9cc;
}
footer {
  align-self: end;
  font-weight: 580;
  font-size: clamp(15px, 4.8 * var(--u), 24px);
  line-height: 1.48;
  text-shadow:
    0 2px 5px #001024,
    0 1px 3px #001024;
}
footer b {
  font-weight: inherit;
}
.medal {
  --medal-size: 1.6em;
  display: inline-block;
  vertical-align: middle;
  margin-right: 0.45em;
}
.foreign .starters span {
  display: block;
}
.foreign .starters b {
  display: block;
}
.foreign footer {
  font-size: var(--note);
}
@container (height<700px) {
  .lights {
    padding-top: calc(var(--top) - 10px);
  }
  .lights.mutual {
    --water: 30cqh;
  }
  .mutual.foreign h2 {
    font-size: clamp(18px, 6.5 * var(--u), 26px);
  }
  .mutual strong,
  .foreign strong {
    font-size: 11cqh;
  }
  .periods {
    margin-bottom: 0.6cqh;
  }
  .periods button {
    min-height: 33px;
  }
  .chart {
    margin-block: 1.7cqh 0.85cqh;
  }
  .starters,
  p {
    margin-top: 0.8cqh;
    font-size: 12px;
  }
}
@container (width>=520px) and (height <590px) {
  .lights {
    width: 86cqw;
    grid-template-columns: 43% 1fr;
    grid-template-rows: auto 1fr;
    column-gap: 5%;
    --moon: 42cqh;
  }
  header {
    align-self: start;
  }
  .sky {
    background-image: none;
  }
  .dawn .sky::after {
    background: linear-gradient(155deg, #173561, #492964);
  }
  .chart p {
    background: #061a33c9;
    align-self: center;
    padding-inline: 6px;
    border-radius: 4px;
  }

  .chart {
    grid-area: 1/2/3/3;
    margin: 0 0 1.5cqh;
  }
  .sea {
    height: 32cqh;
  }
  .water {
    width: 52%;
    left: auto;
  }
  h2,
  h2 span,
  .mutual h2,
  .foreign h2 {
    font-size: 18px;
    line-height: 1.1;
  }
  .periods,
  .starters,
  p {
    margin-top: 0.5cqh;
    font-size: 11px;
  }
  h2 span {
    margin-bottom: 3px;
  }
  .periods button {
    min-height: 26px;
  }
  .periods {
    margin-bottom: 4px;
  }
  strong,
  .mutual strong,
  .foreign strong,
  .many strong {
    font-size: 13cqh;
  }
  footer,
  .foreign footer {
    text-align: left;
    font-size: 12px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .sky {
    animation: moon 1.5s 0.25s both cubic-bezier(0.19, 0.67, 0.2, 1);
  }
  .sea {
    animation: sea 1.05s 0.18s both ease-out;
  }
  h2 {
    animation: rise 0.9s 0.35s both ease-out;
  }
  .nights i {
    animation: light 0.73s calc(0.53s + var(--delay)) backwards cubic-bezier(0.2, 0.64, 0.27, 1);
  }
  .nights [aria-pressed='true'] span {
    animation: shine 0.7s ease-out;
  }
  .sky::after {
    transition: opacity 0.8s;
  }
  .sky,
  .sea {
    transition: filter 0.8s;
  }
  .water svg {
    transition:
      left 0.57s cubic-bezier(0.3, 0.1, 0.18, 1),
      opacity 0.4s;
    animation: appear 0.85s 1.42s backwards;
  }
  .water path:nth-child(3n) {
    animation: glitter 2.5s ease-in-out infinite alternate;
  }
  .water path:nth-child(3n + 1) {
    animation: glitter 3.1s ease-in-out -1.5s infinite alternate-reverse;
  }
  footer {
    animation: rise 0.57s 1.31s backwards;
  }
  @keyframes moon {
    from {
      opacity: 0.22;
      transform: translate(4%, -10%);
    }
  }
  @keyframes sea {
    from {
      opacity: 0;
      transform: translateY(-16%);
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(12px);
    }
  }
  @keyframes light {
    from {
      opacity: 0;
      transform: translateY(24px) scale(0.1);
    }
    70% {
      transform: translateY(-1px) scale(1.3);
    }
  }
  @keyframes glitter {
    to {
      transform: translateX(6px);
      stroke-opacity: 0.4;
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
  @keyframes shine {
    30% {
      filter: brightness(1.34);
    }
  }
}
</style>
