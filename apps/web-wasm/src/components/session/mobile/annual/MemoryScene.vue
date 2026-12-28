<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
import { topicX } from './particles'

const emit = defineEmits<{ select: [index: number] }>()
const props = defineProps<{ report: AnnualReport; scene: 'night' | 'ticket' | 'topics'; isPrivate: boolean }>()
const { report, scene, isPrivate } = props
const { t } = useI18n()
const { year, language, months, peakMonth: peak, voices } = report
const format = (n: number) => n.toLocaleString(language)
const monthNames = months.map(({ month }) => new Date(year, month, 1).toLocaleDateString(language, { month: 'short' }))
const date = (month: number, day: number) =>
  new Date(year, month, day).toLocaleDateString(language, { month: 'short', day: 'numeric' })
const mutual = isPrivate && voices.length === 2 && report.mutualNights.some((m) => m.length)
const nights = mutual ? report.mutualNights : report.lateDays
const total = nights.reduce((n, m) => n + m.length, 0)
const brightest = nights.reduce((best, m, i) => (m.length > nights[best].length ? i : best), 0)
const activeDays = peak.daily.filter(Boolean).length
const top = Math.max(...peak.daily)
const busiest = peak.daily.flatMap((n, i) => (n === top ? [date(peak.month, i + 1)] : []))
const chosen = ref(-1)
const showRanking = ref(true)
const nightMonth = computed(() => (chosen.value === -1 ? brightest : chosen.value))
const firstNight = computed(() => {
  const i = nightMonth.value
  const entries = nights[i]
  if (!mutual || chosen.value < 0 || !entries.length) return ''
  return t('browser.report.firstNight', { date: date(i, entries[0]) })
})
const topics = months.flatMap((m) => (m.representative ? [m.representative.word] : []))
const ends = [topics[0], topics.at(-1)]
const useEnds = ends[0] !== ends[1] && ends.every((word) => word && word.length <= 5)
const month = computed(() => months[chosen.value < 0 ? months.findIndex((m) => m.representative) : chosen.value])
const topic = computed(() => (scene === 'ticket' ? peak.ranked[0] : month.value?.representative))
const pair = [...voices].slice(0, 2)
if (pair[1]?.memberId === report.firstId) pair.reverse()
const split = computed(() => {
  const item = topic.value
  if (!item || !isPrivate || voices.length !== 2 || pair[0].memberId !== report.firstId) return ''
  return pair
    .map(({ name }, i) =>
      t('browser.report.mentions', { name, count: format(i ? item.count - item.firstCount : item.firstCount) })
    )
    .join('  ·  ')
})
const hint = computed(() =>
  t(
    'browser.report.' +
      (scene === 'night'
        ? 'selectNight'
        : scene === 'topics'
          ? 'selectTopic'
          : showRanking.value
            ? 'viewCalendar'
            : 'viewRanking')
  )
)
const ranking = peak.ranked.length
  ? peak.ranked.slice(0, 3)
  : peak.daily
      .map((count, i) => ({ word: date(peak.month, i + 1), count }))
      .filter((d) => d.count)
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
const weekday = (new Date(year, peak.month, 1).getDay() + 6) % 7
const selected = computed(() => (scene === 'topics' ? month.value.month : nightMonth.value))
function choose(i: number) {
  chosen.value = i
  if (scene === 'topics') emit('select', i)
}
function move(e: KeyboardEvent) {
  const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }
  if (!delta[e.key]) return
  e.preventDefault()
  const next = (selected.value + delta[e.key] + 12) % 12
  choose(next)
  ;(e.currentTarget as HTMLElement).querySelectorAll('button')[next]?.focus()
}
</script>
<template>
  <div class="scene" :data-art="scene">
    <div class="heading chapter-title">
      <template v-if="scene === 'night'">
        <h2>
          <strong>{{ format(total) }}</strong>
          {{ t(mutual ? 'browser.report.nights' : 'browser.report.lateDates', total) }}
          <br />
          {{ t(mutual ? 'browser.report.mutual' : 'browser.report.afterDark') }}
        </h2>
        <p v-if="mutual">
          {{ pair.map((v) => t('browser.report.goodnight', { name: v.name, count: format(v.greetings) })).join(' · ') }}
        </p>
        <p v-else>{{ t('browser.report.lateRange') }}</p>
      </template>
      <template v-else-if="scene === 'ticket'">
        <h2>
          {{ t('browser.report.hotMonth', { month: monthNames[peak.month] }) }}
          <br />
          <i18n-t keypath="browser.report.ticketTotal" scope="global" :plural="peak.count">
            <template #count>
              <strong :class="{ many: peak.count >= 100000 }">{{ format(peak.count) }}</strong>
            </template>
          </i18n-t>
        </h2>
        <p>
          {{ t('browser.report.chattedDays', { days: activeDays }, activeDays) }}
        </p>
      </template>
      <template v-else>
        <h2 v-if="useEnds">
          {{ t('browser.report.topicFrom') }}
          <em>{{ ends[0] }}</em>
          <br />
          {{ t('browser.report.topicTo') }}
          <em>{{ ends[1] }}</em>
        </h2>
        <h2 v-else>{{ t('browser.report.topicTitle') }}</h2>
      </template>
    </div>

    <button
      v-if="scene === 'ticket'"
      type="button"
      class="touch"
      :aria-label="hint"
      :aria-pressed="showRanking"
      @click="showRanking = !showRanking"
    >
      <span v-if="!showRanking" class="days">
        <i
          v-for="(n, i) in peak.daily"
          :key="i"
          :style="{
            gridColumnStart: !i ? weekday + 1 : undefined,
            opacity: n ? 0.65 + 0.35 * Math.sqrt(n / top) : 0.24,
          }"
          :class="{ hot: n === top }"
        >
          {{ i + 1 }}
        </i>
      </span>
      <span v-else class="ranking">
        <small>{{ t(peak.ranked.length ? 'browser.report.ranking' : 'browser.report.dayRank') }}</small>
        <span v-for="(item, i) in ranking" :key="item.word" :style="{ '--rank': i }">
          <em>0{{ ranking.findIndex((entry) => entry.count === item.count) + 1 }}</em>
          <span class="truncate">{{ item.word }}</span>
          <b>{{ format(item.count) }}</b>
        </span>
      </span>
    </button>
    <div v-else-if="scene === 'topics'" class="touch rings" @keydown="move">
      <button
        v-for="(m, i) in months"
        :key="i"
        type="button"
        :aria-pressed="selected === i"
        :style="{ '--month': i, left: 'calc(50% + ' + topicX(i) / 4 + ' * var(--u))' }"
        @click="choose(i)"
      >
        <small>{{ monthNames[i] }}</small>
        <span class="truncate">{{ m.representative?.word || '—' }}</span>
      </button>
    </div>
    <div v-else class="touch nights" @keydown="move">
      <button
        v-for="(entries, i) in nights"
        :key="i"
        type="button"
        :aria-pressed="selected === i"
        :aria-label="monthNames[i] + ' · ' + entries.length"
        @click="choose(i)"
      >
        <span>
          <i
            v-for="day in entries"
            :key="day"
            :style="{
              '--day': day,
              '--month': i,
              bottom: ((day - 0.5) / months[i].daily.length) * 96 + '%',
            }"
          />
        </span>
        {{ i + 1 }}
      </button>
    </div>
    <div class="details chapter-detail" aria-live="polite">
      <span class="hint">
        <UIcon name="i-lucide-hand" />
        {{ hint }}
      </span>
      <template v-if="scene === 'night'">
        <b>
          {{ monthNames[nightMonth] }} ·
          {{ t('browser.report.litNights', { count: nights[nightMonth].length }, nights[nightMonth].length) }}
        </b>
        <p>{{ firstNight || t(mutual ? 'browser.report.light' : 'browser.report.lateLight') }}</p>
      </template>
      <template v-else-if="scene === 'ticket' && (!showRanking || !topic)">
        <b>
          {{
            t(
              'browser.report.monthPeak',
              { date: busiest.length === 2 ? busiest.join(' · ') : busiest[0], count: format(top) },
              top
            )
          }}
        </b>
        <p>
          {{
            busiest.length > 1
              ? t('browser.report.tiedDays', { days: busiest.length })
              : t('browser.report.dayShare', { percent: Math.round((top / peak.count) * 100) })
          }}
        </p>
      </template>
      <template v-else>
        <b v-if="topic">
          {{ monthNames[scene === 'ticket' ? peak.month : month.month] }} ·
          {{ t('browser.report.wordCount', { word: topic.word, count: format(topic.count) }, topic.count) }}
        </b>
        <b v-else>
          {{ monthNames[month.month] }} ·
          {{ t('browser.sessions.messages', { count: format(month.count) }, month.count) }}
        </b>
        <p>{{ split || (scene === 'ticket' ? t('browser.report.ranking') : t('browser.report.monthlyWord')) }}</p>
      </template>
    </div>
  </div>
</template>
<style scoped>
.scene {
  position: absolute;
  inset: 0;
  margin: auto;
  width: var(--measure);
  text-align: left;
  line-height: 1.34;
  display: flex;
  flex-direction: column;
  gap: 2cqh;
  padding-block: max(var(--top), 10cqh) max(var(--bottom), 10cqh);
}
h2 {
  font-size: var(--headline);
  font-weight: 750;
  letter-spacing: -0.035em;
  text-wrap: pretty;
}
strong,
em {
  font-weight: 800;
  font-style: normal;
  color: var(--accent);
}
strong {
  font: 820 var(--figure)/1.1 system-ui;
  letter-spacing: -0.045em;
}
strong.many {
  font-size: 1.45em;
}
.heading p,
.details p {
  font-size: var(--note);
  margin-top: 0.48em;
  color: var(--muted);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  -webkit-line-clamp: 2;
}
button {
  cursor: pointer;
}
.details {
  text-align: right;
}
.details b {
  font-size: 1.17em;
  font-weight: 680;
}
.details .hint {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.36em;
  font-size: max(12px, 0.88 * var(--note));
  margin-bottom: 0.67em;
  color: var(--muted);
}
[data-art='topics'] {
  gap: 0;
}
[data-art='topics'] h2 {
  font-size: clamp(18px, 5.9 * var(--u), 30px);
}
[data-art='topics'] em {
  font-size: 1.2em;
}
[data-art='topics'] .details {
  margin-top: auto;
}
.rings {
  position: absolute;
  top: 22.5%;
  height: 52%;
  left: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
}
.rings button {
  position: relative;
  translate: -50%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6em;
  height: calc(100% / 12);
  width: 65%;
  min-height: 0;
  font-size: clamp(13px, 4.2 * var(--u), 19px);
  color: #f8f6ff;
  text-shadow:
    0 1px 5px #050623,
    0 0 8px #030321;
}
.rings small {
  font-size: 0.73em;
  font-weight: 550;
  opacity: 0.86;
}
.rings span {
  max-width: 7em;
  font-weight: 600;
}
.rings [aria-pressed='true'] {
  color: var(--accent);
  font-size: clamp(15px, 5.4 * var(--u), 25px);
}
.rings [aria-pressed='true'] span {
  font-weight: 800;
}
.nights {
  flex: 1;
  display: flex;
  align-items: stretch;
  gap: 1.5%;
  min-height: 0;
  margin-block: 2cqh;
}
.nights button {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  align-items: center;
  font-size: clamp(10px, 2.9 * var(--u), 14px);
  color: #e8e4ff;
}
.nights span {
  position: relative;
  flex: 1;
  min-height: 0;
  width: 100%;
  margin: 0 0 0.8em;
  background: linear-gradient(90deg, transparent 48%, #c6e2ff26 49% 51%, transparent 52%);
}
.nights i {
  position: absolute;
  left: 50%;
  translate: -50% 0;
  width: clamp(5px, 1.52 * var(--u), 8px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: #c9dcff;
  box-shadow: 0 0 8px #70acff96;
}
.nights button[aria-pressed='true'] {
  color: #ffdf8a;
  font-weight: 800;
}
.nights [aria-pressed='true'] i {
  width: 62%;
  height: clamp(4px, 0.74cqh, 7px);
  background: #ffdc7a;
  box-shadow: 0 0 12px #ffb13caa;
  border-radius: 100px;
}
[data-art='ticket'] .touch {
  position: relative;
  width: 100%;
  text-align: left;
  margin: auto 0;
  color: #2b1e20;
  min-height: 32cqh;
}
.days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 0.4em;
  font-size: clamp(13px, 4.4 * var(--u), 20px);
  font-variant-numeric: tabular-nums;
}
.days i {
  font-style: normal;
  background: #fffcf4;
  border-radius: 50%;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
}
.days .hot {
  color: white;
  background: #e3431d;
  font-weight: 700;
}
.ranking {
  display: grid;
  gap: 0.85cqh;
}
.ranking small {
  font-size: var(--note);
  font-weight: 650;
  margin-bottom: 0.36em;
}
.ranking > span {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 0.75em;
  padding: 2.15cqh 6%;
  font-size: 1.21em;
  font-weight: 650;
  overflow: hidden;
  border-radius: 4px 22px 22px 22px;
  background: #f6502b;
  color: #fff8ef;
}
.ranking > span:nth-of-type(2) {
  margin-left: 4%;
  background: #ff9932;
  color: #321d14;
}
.ranking > span:nth-of-type(3) {
  margin-left: 8%;
  background: #ffd469;
  color: #321d14;
}
.ranking em {
  font: 830 1.32em/1 system-ui;
  color: inherit;
  letter-spacing: -0.055em;
}
.ranking b {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
[data-art='ticket'] .heading p {
  font-weight: 600;
}
[data-art='ticket'] .details {
  text-align: left;
}
[data-art='ticket'] .hint {
  justify-content: flex-start;
}
@container (height<710px) {
  .scene {
    padding-block: var(--top) var(--bottom);
    gap: 1.2cqh;
  }
  .details .hint {
    margin-bottom: 0.3em;
  }
  .details p {
    margin-top: 0.24em;
  }
  [data-art='topics'] .heading {
    margin-top: -5px;
  }
  [data-art='topics'] .details {
    margin-bottom: -4px;
  }
  [data-art='topics'] .details p {
    font-size: 12px;
  }
  .days {
    width: min(100%, 46cqh);
    margin-inline: auto;
  }
}
@container (width >= 520px) and (height < 540px) {
  .scene {
    width: 86%;
    display: grid;
    grid-template-columns: 46% 50%;
    column-gap: 4%;
    align-content: center;
    row-gap: 2cqh;
  }
  .heading,
  .details {
    grid-column: 1;
    text-align: left;
  }
  .details .hint {
    justify-content: flex-start;
  }
  .touch {
    grid-area: 1/2/3/3;
    margin: 0;
    align-self: center;
    max-height: calc(100cqh - var(--top) - var(--bottom));
  }
  .nights {
    height: 59cqh;
  }
  .nights i,
  .nights [aria-pressed='true'] i {
    height: 4px;
  }
  .rings {
    position: relative;
    top: 0;
    height: 58cqh;
  }
  .rings button {
    font-size: 12px;
  }
  .ranking > span {
    padding: 1.5cqh 5%;
  }
  .days {
    width: min(100%, 61cqh);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .nights i {
    animation: light 0.5s calc(0.49s + var(--day) * 0.021s + var(--month) * 0.025s) ease-out backwards;
  }
  .ranking > span,
  .days,
  .rings button {
    animation: appear 0.52s ease-out backwards;
  }
  .rings button {
    animation-delay: calc(0.38s + var(--month) * 0.06s);
  }
  .ranking > span {
    animation-delay: calc(0.12s * var(--rank));
  }
  @keyframes light {
    from {
      opacity: 0;
      scale: 0.28;
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }
}
</style>
