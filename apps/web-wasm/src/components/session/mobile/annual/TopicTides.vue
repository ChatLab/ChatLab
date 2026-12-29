<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const { months, voices, firstId, year, language } = report
const fmt = (n: number) => n.toLocaleString(language)
const labels = months.map((m) => new Date(year, m.month, 1).toLocaleDateString(language, { month: 'short' }))
const filled = months.filter((m) => m.representative)
const first = filled[0].representative!.word
const last = filled.at(-1)!.representative!.word
const lead = first !== last && Math.max(first.length, last.length) <= 5
const selected = ref(filled.reduce((a, b) => (Math.abs(a.month - 5) <= Math.abs(b.month - 5) ? a : b)).month)
const month = computed(() => months[selected.value])
const word = computed(() => month.value.representative)
const people = computed(() => {
  const item = word.value
  if (!item || voices.length !== 2 || !voices.some((p) => p.memberId === firstId)) return []
  return report.pair.map((p) => ({
    name: p.name,
    count: p.memberId === firstId ? item.firstCount : item.count - item.firstCount,
  }))
})
const stops = [
  [20, 27],
  [78, 28.5],
  [33, 33.5],
  [77, 36],
  [23, 41.5],
  [66, 41],
  [21, 68.2],
  [78, 70.6],
  [30, 75.4],
  [72, 79.2],
  [28, 84.5],
  [72, 88],
]
function walk(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  const buttons = Array.from((e.currentTarget as HTMLElement).querySelectorAll('button'))
  selected.value = (buttons.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowRight' ? 1 : 11)) % 12
  buttons[selected.value].focus()
}
</script>
<template>
  <div class="tides">
    <header>
      <small>{{ t('browser.report.selectTopic') }}</small>
      <h2
        v-if="lead"
        :style="{
          '--letters':
            Math.max(
              first.length + t('browser.report.topicFrom').length,
              last.length + t('browser.report.topicTo').length
            ) + 2,
        }"
      >
        <span>{{ t('browser.report.topicFrom') }}「{{ first }}」</span>
        <span>{{ t('browser.report.topicTo') }}「{{ last }}」</span>
      </h2>
      <h2 v-else class="single">{{ t('browser.report.topicTitle') }}</h2>
    </header>
    <svg viewBox="0 0 400 780" preserveAspectRatio="none" class="foam" aria-hidden="true">
      <g fill="none" stroke="white" stroke-linecap="round">
        <path
          v-for="n in 4"
          :key="n"
          :style="{ '--i': n }"
          pathLength="1"
          :d="`M-20 ${476 - n * 7} Q ${64 + n * 8} ${335 - n * 8} 187 349 T 430 328`"
        />
      </g>
      <g fill="white">
        <circle
          v-for="n in 32"
          :key="n"
          :cx="(n * 17) % 138"
          :cy="432 - ((n * 17) % 138) * 0.61"
          :r="0.6 + ((n * 13) % 7) / 4"
          :style="{ '--i': n }"
        />
      </g>
    </svg>
    <div class="months" @keydown="walk">
      <button
        v-for="(m, i) in months"
        :key="i"
        type="button"
        :aria-pressed="selected === i"
        :class="{ long: (m.representative?.word.length ?? 0) > 3 }"
        :style="{ '--x': stops[i][0] + '%', '--y': stops[i][1] + '%', '--i': i }"
        @click="selected = i"
      >
        <small class="stamp">{{ labels[i] }}</small>
        <span class="truncate">{{ m.representative?.word || '—' }}</span>
      </button>
    </div>
    <div class="readout" aria-live="polite" aria-atomic="true">
      <div :key="selected" class="picked">
        <h3 :class="{ long: (word?.word.length ?? 0) > 4 }">
          {{ labels[selected] }}
          <span v-if="word" class="truncate" :title="word.word">{{ word.word }}</span>
        </h3>
        <i18n-t v-if="word" scope="global" tag="strong" keypath="browser.report.monthlyMentions" :plural="word.count">
          <template #count>
            <b>{{ fmt(word.count) }}</b>
          </template>
        </i18n-t>
        <strong v-else>{{ t('browser.sessions.messages', { count: fmt(month.count) }, month.count) }}</strong>
        <p v-if="people.length">
          <span v-for="(person, index) in people" :key="index">
            <em class="truncate">{{ person.name }}</em>
            {{ t('browser.report.highlights.mentions', { count: fmt(person.count) }, person.count) }}
          </span>
        </p>
        <p v-else>{{ t('browser.report.monthlyWord') }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tides {
  position: absolute;
  inset: calc(var(--top) - 19px) 0 calc(var(--bottom) - 17px);
  margin: auto;
  width: min(100%, 94cqh);
  font-family: var(--serif);
  color: #07231f;
  isolation: isolate;
  container-type: size;
}
.tides::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: url('./season-tides.webp') center/100% 100% no-repeat;
  mask-image: linear-gradient(transparent, #000 8% 90%, transparent);
}
header {
  position: absolute;
  top: 2.6%;
  left: 6.5%;
  width: 88%;
  text-align: left;
}
header small {
  display: inline-block;
  font: 650 clamp(13px, 1.95cqh, 17px)/1.35 system-ui;
  background: linear-gradient(174deg, transparent 42%, #21c3a25e 43% 71%, transparent 72%) left bottom/90% 8px no-repeat;
}
h2 {
  margin-top: 1cqh;
  font-weight: 900;
  letter-spacing: -0.04em;
  font-size: min(12.7cqw, 6.95cqh, calc(86cqw / var(--letters, 7)));
  line-height: 1.11;
  color: #051410;
  -webkit-text-stroke: 0.025em;
}
h2 span {
  display: block;
}
.single {
  max-width: 8em;
  text-wrap: balance;
}
.foam,
.months {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.foam {
  pointer-events: none;
}
.foam path {
  opacity: 0;
}
.foam circle {
  opacity: 0.74;
}
.months button {
  --tone: #093f66;
  position: absolute;
  left: var(--x);
  top: var(--y);
  width: 36%;
  min-height: min(44px, 6.6cqh);

  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 0.34em;
  line-height: 1.25;
  color: var(--tone);
  text-shadow:
    0 0 7px #fff,
    0 1px 4px #fff;
  font-size: min(6.2cqw, 3.6cqh, 33px);
  font-weight: 900;
  transform: translate(-50%, -50%) rotate(-6deg) skew(-9deg);
  cursor: pointer;
}
.months button:nth-child(n + 3) {
  --tone: #982749;
}
.months button:nth-child(n + 5) {
  --tone: #00523b;
}
.months button:nth-child(n + 9) {
  --tone: #90360e;
}
.months button:nth-child(11) {
  --tone: #702b45;
}
.months button.long {
  font-size: min(4.5cqw, 3.15cqh);
}
.months button small {
  font-size: 0.8em;
  white-space: nowrap;
}
.months button[aria-pressed='true'] span,
.months button:hover span {
  text-decoration: underline;
  text-underline-offset: 0.12em;
}
.months button:focus-visible {
  outline: 2px solid;
}
.readout {
  position: absolute;
  inset: 45.6% 2% auto;
  text-align: center;
  font-size: clamp(12px, min(4.1cqw, 2.24cqh), 20px);
  line-height: 1.3;
  text-shadow:
    0 0 10px #fff,
    0 1px 3px #fff;
}
h3 {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.34em;
  font-size: min(10cqw, 5.55cqh);
  line-height: 1.5;
  font-weight: 900;
  transform: skew(-8deg);
}
h3.long {
  font-size: min(6.5cqw, 4cqh);
}
.months button[aria-pressed='true'] .stamp::before {
  content: '';
  display: inline-block;
  margin-right: 0.45em;
  vertical-align: 0.19em;
  width: 0.33em;
  height: 0.33em;
  background: var(--tone);
  outline: 1px solid var(--tone);
  outline-offset: 3px;
  border-radius: 50%;
}
strong {
  display: block;
  font-size: 1.34em;
  line-height: 1.05;
  font-weight: 700;
  margin: 0.32em 0 0.22em;
}
b {
  font-size: 1.78em;
  font-style: italic;
  font-weight: 900;
  vertical-align: -0.06em;
}
p,
p span {
  display: flex;
  justify-content: center;
  align-items: center;
  font-weight: 650;
  white-space: nowrap;
  gap: 0.4em;
}
p {
  font-family: system-ui;
  white-space: normal;
}
p span {
  max-width: 47%;
  gap: 0.25em;
}
p span + span:before {
  content: '·';
  margin-right: 0.18em;
}
em {
  font-style: normal;
}
@media (prefers-reduced-motion: no-preference) {
  .tides:before {
    animation: flood 1.85s 0.23s cubic-bezier(0.24, 0.75, 0.26, 1) backwards;
  }
  h2 span,
  .months button {
    animation: crest 0.78s calc(0.59s + var(--i, 0) * 0.076s) cubic-bezier(0.22, 0.7, 0.15, 1) backwards;
  }
  h2 span:nth-child(2) {
    --i: 1;
  }
  .readout {
    animation: crest 0.66s 1.1s ease-out backwards;
  }
  .months button[aria-pressed='true'] .stamp::before {
    animation: mark 0.54s ease-out;
  }
  .picked {
    animation: crest 0.45s ease-out;
  }
  .foam path {
    stroke-dasharray: 0.28 1;
    animation: break 2.8s calc(0.52s + var(--i) * 0.16s) ease-out infinite;
  }
  .foam circle {
    animation: spray 2.2s calc(1s + var(--i) * 0.065s) ease-out infinite both;
  }
}
@keyframes mark {
  from {
    outline-offset: 13px;
    outline-color: transparent;
    scale: 0.6;
  }
}
@keyframes flood {
  from {
    clip-path: ellipse(34% 0 at 46% 10%);
  }
  to {
    clip-path: ellipse(160% 115% at 46% 10%);
  }
}
@keyframes crest {
  from {
    opacity: 0;
    translate: 0 12px;
  }
}
@keyframes break {
  0% {
    stroke-dashoffset: 0.28;
    opacity: 0;
  }
  35% {
    opacity: 0.82;
  }
  85%,
  100% {
    stroke-dashoffset: -1;
    opacity: 0;
  }
}
@keyframes spray {
  0% {
    opacity: 0;
  }
  20% {
    opacity: 1;
  }
  75%,
  100% {
    transform: translate(19px, -30px);
    opacity: 0;
  }
}
@container (aspect-ratio > 1/1) {
  .tides {
    width: 100%;
  }
}
@container (aspect-ratio> 4/5) {
  header {
    top: 4%;
    left: 4%;
  }
  header small {
    font-size: clamp(12px, 3.7cqh, 15px);
  }
  h2 {
    font-size: min(8.5cqh, calc(40cqw / var(--letters, 7)));
  }
  .months button {
    font-size: min(4cqw, 5.4cqh);
    width: 25%;
    min-height: 11cqh;
  }
  .months button.long {
    font-size: min(2.75cqw, 4.7cqh);
  }
  .months button:nth-child(-n + 6) {
    left: calc(52% + mod(var(--i), 2) * 31%);
    top: calc(11% + round(down, var(--i) / 2, 1) * 13%);
  }
  .months button:nth-child(n + 7) {
    left: calc(52% + mod(var(--i), 2) * 31%);
    top: calc(63% + round(down, (var(--i) - 6) / 2, 1) * 13%);
  }
  .readout {
    inset: 43% auto auto 1%;
    width: 39%;
    font-size: clamp(12px, 3.9cqh, 18px);
  }
  h3 {
    font-size: 7.6cqh;
  }
  .readout p {
    flex-wrap: wrap;
  }
  .readout p span {
    max-width: 95%;
  }
}
</style>
