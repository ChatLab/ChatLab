<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
import FireworkWeek from './FireworkWeek.vue'
const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const { year, language, peakMonth: peak, week, showMonth, pair } = report
const fmt = (n: number) => n.toLocaleString(language)
const messages = (n: number) => t('browser.sessions.messages', { count: fmt(n) }, n)
const month = new Date(year, peak.month, 1).toLocaleDateString(language, { month: 'short' })
const date = (m: number, day: number) =>
  new Date(year, m, day).toLocaleDateString(language, { month: 'short', day: 'numeric' })
const weekDates = week ? date(week.start.month, week.start.day) + ' — ' + date(week.end.month, week.end.day) : ''
const inMonth = week && week.start.month === peak.month && week.end.month === peak.month
const weekDays = week?.counts.filter(Boolean).length ?? 0
const activeDays = peak.daily.filter(Boolean).length
const tied = report.months.filter((m) => m.count === peak.count).length > 1
const weekday = (new Date(year, peak.month, 1).getDay() + 6) % 7
const top = Math.max(...peak.daily)
const busiest = peak.daily.flatMap((n, i) => (n === top ? [date(peak.month, i + 1)] : []))
const topic = peak.ranked[0]
const ranking = topic
  ? peak.ranked.slice(0, 3)
  : peak.daily
      .map((count, i) => ({ word: date(peak.month, i + 1), count }))
      .filter((d) => d.count)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
const first = pair.findIndex((v) => v.memberId === report.firstId)
const options = [...(week ? (['week'] as const) : []), ...(showMonth ? (['monthCalendar', 'monthRank'] as const) : [])]
const mode = ref(options[0])
const showingWeek = computed(() => mode.value === 'week')
const total = computed(() => (showingWeek.value && week ? week.total : peak.count))
const day = ref(-1)
function choose(view: typeof mode.value) {
  mode.value = view
  day.value = -1
}
const bar = computed(() => {
  if (showingWeek.value)
    return t(weekDays === 7 ? 'browser.report.highlights.everyDay' : 'browser.report.highlights.someDays', {
      days: weekDays,
    })
  if (mode.value === 'monthRank' && topic)
    return t('browser.report.wordCount', { word: topic.word, count: fmt(topic.count) }, topic.count)
  if (day.value >= 0 && mode.value === 'monthCalendar')
    return date(peak.month, day.value + 1) + ' · ' + messages(peak.daily[day.value])
  if (inMonth && week && mode.value === 'monthCalendar') return weekDates + ' · ' + messages(week.total)
  return busiest.length > 2
    ? t('browser.report.highlights.dayMax', { count: fmt(top) }, top)
    : t('browser.report.monthPeak', { date: busiest.join(' · '), count: fmt(top) }, top)
})
const title = computed(() =>
  t(
    showingWeek.value
      ? 'browser.report.highlights.busiestWeek'
      : tied
        ? 'browser.report.highlights.firstPlace'
        : 'browser.report.highlights.topMonth',
    { month }
  )
)
const peakNote = computed(() => {
  if (day.value < 0 && busiest.length > 1) return t('browser.report.tiedDays', { days: busiest.length })
  const value = day.value < 0 ? top : peak.daily[day.value]
  return t('browser.report.dayShare', { percent: Math.round((value / peak.count) * 100) })
})
</script>
<template>
  <div class="festival" :class="{ monthly: !showingWeek, foreign: !language.startsWith('zh') }">
    <svg class="spray" viewBox="0 0 390 844" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="comet" x2="15%" y2="100%">
          <stop stop-color="#ffbf7f" stop-opacity="0" />
          <stop offset=".73" stop-color="#ff8763" />
          <stop offset="1" stop-color="#ffefae" />
        </linearGradient>
        <g id="comets" stroke="url(#comet)" fill="none">
          <path
            v-for="n in 17"
            :key="n"
            :d="'M' + (28 + n * 8) + ' ' + (17 + Math.sin(n * 0.51) * 29) + ' Q202 -40 239 135'"
            :transform="'rotate(' + (n - 10) * 3 + ' 239 135)'"
            :stroke-width="n % 3 ? 0.64 : 1.1"
            :stroke-dasharray="n % 4 ? '1 2.8' : '158 7'"
            :opacity="0.38 + (n % 5) * 0.13"
          />
        </g>
      </defs>
      <use href="#comets" transform="translate(165 -30)" />
      <use href="#comets" transform="translate(153 317) scale(-.85 .85) rotate(36 230 135)" />
      <use href="#comets" transform="translate(470 259) rotate(88 110 0) scale(.76)" />
    </svg>
    <header aria-live="polite">
      <p>{{ showingWeek ? weekDates : t('browser.report.chattedDays', { days: activeDays }, activeDays) }}</p>
      <h2>{{ title }}</h2>
      <div class="count" :style="{ '--length': Math.max(3, fmt(total).length) }">
        <strong>{{ fmt(total) }}</strong>
        {{ t('browser.report.highlights.unit', total) }}
      </div>
    </header>
    <FireworkWeek
      v-if="showingWeek && week"
      :week="week"
      :year="year"
      :language="language"
      :peak-date="report.peakDay.date"
    />
    <div v-else-if="mode === 'monthCalendar'" class="dates">
      <div class="days">
        <button
          v-for="(n, i) in peak.daily"
          :key="i"
          type="button"
          :aria-label="date(peak.month, i + 1) + ' · ' + messages(n)"
          :aria-pressed="day === i"
          :class="{ hot: n === top, during: inMonth && week && i + 1 >= week.start.day && i + 1 <= week.end.day }"
          :style="{ gridColumnStart: !i ? weekday + 1 : undefined, '--heat': n ? Math.sqrt(n / top) : 0 }"
          @click="day = day === i ? -1 : i"
        >
          {{ i + 1 }}
        </button>
      </div>
    </div>
    <div v-else class="ranking">
      <p>{{ t(topic ? 'browser.report.ranking' : 'browser.report.highlights.dayRank') }}</p>
      <ol>
        <li v-for="(entry, i) in ranking" :key="entry.word" :style="{ '--delay': i * 0.1 + 's' }">
          <em>0{{ ranking.findIndex((v) => v.count === entry.count) + 1 }}</em>
          <span class="truncate" :title="entry.word">{{ entry.word }}</span>
          <b>
            {{
              topic
                ? t('browser.report.highlights.mentions', { count: fmt(entry.count) }, entry.count)
                : messages(entry.count)
            }}
          </b>
        </li>
      </ol>
    </div>
    <footer>
      <div aria-live="polite" class="conclusion">
        <b>{{ bar }}</b>
        <p v-if="mode === 'monthRank' && topic && first >= 0" class="owners">
          <span v-for="(v, i) in pair" :key="v.memberId" :title="v.name">
            <span class="truncate">{{ v.name }}</span>
            {{
              t(
                'browser.report.highlights.mentions',
                { count: fmt(i === first ? topic.firstCount : topic.count - topic.firstCount) },
                i === first ? topic.firstCount : topic.count - topic.firstCount
              )
            }}
          </span>
        </p>
        <p v-else-if="mode === 'monthCalendar' && inMonth">{{ t('browser.report.highlights.insideMonth') }}</p>
        <p v-else-if="!showingWeek && !(mode === 'monthRank' && topic)">{{ peakNote }}</p>
      </div>
      <div v-if="options.length > 1" class="options">
        <button v-for="view in options" :key="view" type="button" :aria-pressed="mode === view" @click="choose(view)">
          {{ t('browser.report.highlights.' + view, { month }) }}
        </button>
      </div>
    </footer>
  </div>
</template>
<style scoped>
.festival {
  position: absolute;
  inset: 0;
  width: var(--measure);
  margin: auto;
  padding-block: max(calc(var(--top) - 7px), 7.1cqh) var(--bottom);
  color: #fff3d7;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto;
  font: 600 clamp(15px, 5 * var(--u), 25px)/1.18 var(--serif);
  font-variant-numeric: lining-nums;
  text-shadow: 0 1px 6px #17052777;
}
.spray {
  position: absolute;
  inset: 0 -9%;
  width: 118%;
  height: 100%;
  z-index: -1;
  overflow: visible;
  pointer-events: none;
}
header {
  padding-top: min(0.8cqh, 7px);
}
h2 {
  position: relative;
  font-size: clamp(30px, 14.5 * var(--u), 69px);
  font-weight: 850;
  letter-spacing: -0.045em;
  margin: 0.23em -0.14em 0.18em;
  line-height: 1.06;
  transform: rotate(-3deg) skewX(-7deg);
  text-shadow: 0 1px 2px #46407966;
  text-wrap: balance;
}
h2::after {
  content: '';
  position: absolute;
  bottom: -0.55em;
  left: 18%;
  width: 63%;
  height: 0.51em;
  border-top: 1.6px solid #ffa749;
  border-radius: 50%;
  filter: drop-shadow(0 0 3px #ff8244);
  transform: rotate(-5deg);
}
.count {
  display: flex;
  justify-content: center;
  align-items: baseline;
  gap: 0.27em;
  margin-top: 1.8cqh;
  font-size: min(10 * var(--u), 4.8cqh);
  line-height: 0.94;
}
strong {
  font-size: min(39 * var(--u), 16cqh, 114 * var(--u) / var(--length) * 1.13);
  font-family: 'Bodoni 72', 'Times New Roman', var(--serif);
  font-style: italic;
  font-weight: 600;
  letter-spacing: -0.055em;
  text-shadow:
    0 0 11px #ff98444a,
    0 0 22px #ff7a3136;
}
.foreign h2,
.monthly h2 {
  font-size: clamp(23px, 8.3 * var(--u), 40px);
}
.foreign .count {
  font-size: calc(var(--note) * 1.35);
}
.foreign strong {
  font-size: min(28 * var(--u), 14cqh, 90 * var(--u) / var(--length) * 1.2);
}
.monthly strong {
  font-size: min(21 * var(--u), 11cqh, 110 * var(--u) / var(--length));
}
.monthly .count {
  font-size: var(--note);
}
.dates {
  container-type: size;
  display: grid;
  place-items: center;
}
.days {
  width: min(100cqw, 110cqh);
  height: min(96cqh, 84cqw);
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  grid-auto-rows: 1fr;
  gap: 2px;
  align-items: center;
  justify-items: center;
}
button {
  cursor: pointer;
}
.days button {
  height: min(100%, 15cqh);
  aspect-ratio: 1;
  max-width: 100%;
  font:
    600 clamp(12px, 7cqh, 20px)/1 system-ui,
    sans-serif;
  position: relative;
  isolation: isolate;
}
.days button::before {
  content: '';
  position: absolute;
  inset: 5%;
  background: #ff9563;
  border-radius: 50%;
  opacity: calc(var(--heat) * 0.52);
  z-index: -1;
}
.days .during {
  border-radius: 50%;
  outline: 1px solid #ffe1ae;
  outline-offset: -1px;
}
.days .hot::before,
.days [aria-pressed='true']::before {
  opacity: 1;
  background: #ffd47e;
  box-shadow: 0 0 13px #ffc06f;
}
.days .hot,
.days [aria-pressed='true'] {
  color: #3b1840;
  text-shadow: none;
}
.days [aria-pressed='true'] {
  border-radius: 50%;
  outline: 2px solid white;
}
.ranking {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1.2cqh;
}
.ranking p {
  font-size: var(--note);
}
.ranking li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 0.68em;
  align-items: center;
  text-align: left;
  padding: 1.1cqh 0.5em;
  border-bottom: 1px solid #ffdf9955;
  font-size: clamp(16px, 6.4 * var(--u), 31px);
}
.ranking em {
  color: #ffdf9b;
  font-size: 1.55em;
}
.ranking b {
  font-size: var(--note);
  white-space: nowrap;
}
footer {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1.5cqh;
  padding-block: 1.8cqh 0.6cqh;
}
.conclusion {
  font-size: clamp(19px, 6.37 * var(--u), 32px);
  text-shadow: 0 1px 5px #190842;
}
.conclusion b {
  font-weight: 670;
  text-wrap: balance;
}
.monthly .conclusion,
.foreign .conclusion {
  font-size: clamp(15px, 4.8 * var(--u), 22px);
}
.conclusion p {
  font-size: var(--note);
  margin-top: 0.48em;
}
.owners {
  display: flex;
  gap: 1em;
  justify-content: center;
}
.owners > span {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  white-space: nowrap;
  gap: 4px;
}
.owners .truncate {
  min-width: 0;
}
.options {
  display: flex;
  justify-content: space-evenly;
  gap: 0.7em;
}
.options button {
  position: relative;
  min-height: 42px;
  font:
    620 var(--note)/1.2 system-ui,
    sans-serif;
  text-shadow: 0 1px 5px #190842;
}
.options button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  left: 15%;
  right: 15%;
  bottom: 1px;
  height: 3px;
  background: #ffdc8c;
  border-radius: 9px;
}
@container (height<650px) {
  header {
    padding: 0;
  }
  footer {
    gap: 1.1cqh;
    padding: 1.35cqh 0 0;
  }
  .options button {
    min-height: 34px;
  }
  .ranking li {
    padding-block: 0.84cqh;
  }
}
@container (width>=520px) and (height <590px) {
  .festival {
    width: 90cqw;
    grid-template-columns: 40% 55%;
    column-gap: 5%;
    grid-template-rows: 1fr auto;
    align-items: center;
  }
  .festival header {
    grid-row: span 2;
  }
  .festival h2 {
    font-size: min(5.2cqw, 8cqh);
  }
  .festival .count {
    flex-direction: column;
    font-size: 14px;
    gap: 0.5em;
    align-items: center;
  }
  .festival strong {
    font-size: min(11cqw, 60cqw / var(--length), 19cqh);
  }
  .dates,
  .ranking {
    height: 100%;
  }
  .ranking li {
    padding-block: 1px;
    font-size: 14px;
  }
  .options button {
    font-size: 11px;
    min-height: 25px;
  }
  footer {
    gap: 1cqh;
    padding-block: 0.5cqh;
  }
  .festival .conclusion {
    font-size: 13px;
  }
  .conclusion p {
    font-size: 11px;
    margin: 3px 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  h2 {
    animation: enter 0.73s 0.3s both;
  }
  strong {
    animation: light 0.8s 0.56s both;
  }
  .days,
  .ranking li {
    animation: light 0.45s var(--delay, 0s) backwards;
  }
  .spray {
    animation: flare 1.65s 0.42s both ease-out;
  }
  @keyframes light {
    from {
      opacity: 0;
      translate: 0 14px;
    }
  }
  @keyframes enter {
    from {
      opacity: 0;
      clip-path: inset(-50% 100% -50% -10%);
    }
    to {
      clip-path: inset(-50% -10% -50% -10%);
    }
  }
  @keyframes flare {
    from {
      opacity: 0;
      transform: scale(0.86);
    }
  }
}
</style>
