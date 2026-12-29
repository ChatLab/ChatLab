<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import WordMonths from './WordMonths.vue'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const chosenWord = defineModel<string>('chosenWord', { required: true })
const { t } = useI18n()
const { year, language, dictionary, words, pair } = report
const fmt = (n: number) => n.toLocaleString(language)
const term = computed(() => words.find((w) => w.word === chosenWord.value) ?? dictionary ?? words[0])
const shared = computed(() => dictionary?.word === term.value.word)
const others = words.filter((w) => w.word !== (dictionary?.word ?? words[0].word))
const sets = Math.ceil(others.length / 12)
const batch = ref(Math.max(0, Math.floor(others.findIndex((w) => w.word === chosenWord.value) / 12)))
const cloud = computed(() => others.slice(batch.value * 12, batch.value * 12 + 12))
const title = dictionary ? 'browser.report.vocabulary.title' : 'browser.report.words'
const rank = (count: number) => words.findIndex((w) => count === w.count) + 1
function reset(e: MouseEvent) {
  ;(e.currentTarget as HTMLElement).closest('section')?.focus({ preventScroll: true })
  chosenWord.value = ''
  batch.value = 0
}
</script>
<template>
  <div class="ink">
    <header>
      <div class="masthead">
        <h2>
          <b>{{ year }}</b>
          {{ t(title) }}
        </h2>
        <button v-if="sets > 1" type="button" class="switch" @click="batch = (batch + 1) % sets">
          {{ t('browser.report.vocabulary.nextSet') }}
          <span>{{ batch + 1 }}/{{ sets }}</span>
        </button>
      </div>
      <i18n-t
        v-if="dictionary"
        tag="p"
        scope="global"
        :keypath="
          dictionary.sizes[0] === dictionary.sizes[1]
            ? 'browser.report.vocabulary.equal'
            : 'browser.report.vocabulary.overlap'
        "
        :plural="dictionary.overlap"
      >
        <template #left>{{ dictionary.sizes[0] }}</template>
        <template #right>{{ dictionary.sizes[1] }}</template>
        <template #count>
          <b>{{ dictionary.overlap }}</b>
        </template>
      </i18n-t>
    </header>
    <div class="overprint">
      <svg class="bands" viewBox="0 0 400 500" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <filter id="ink-edge" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency=".46" numOctaves="2" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="9" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <g filter="url(#ink-edge)">
          <path fill="#2246c9" d="M-24 -23Q122 22 260 109T504 198L465 309Q339 414 131 451Q34 477-24 521Z" />
          <path fill="#ff313e" d="M424 -27Q308 25 149 94T-83 205L-55 312Q59 386 234 434Q330 468 424 521Z" />
        </g>
      </svg>
      <div v-if="words.length > 5" class="cloud">
        <button
          v-for="(w, i) in cloud"
          :key="w.word"
          type="button"
          :style="{
            '--rank': i,
            '--scale': Math.sqrt(w.count / words[0].count),
            '--chars': Math.max(2, w.word.length),
          }"
          :title="w.word"
          :aria-pressed="w.word === term.word"
          @click="chosenWord = w.word"
        >
          <span class="truncate">{{ w.word }}</span>
        </button>
      </div>
      <div class="focus" aria-live="polite" aria-atomic="true">
        <h3
          :key="term.word"
          :style="{ '--letters': Math.max(2, term.word.length) }"
          :title="term.word"
          class="truncate"
        >
          {{ term.word }}
        </h3>
        <i18n-t scope="global" keypath="browser.report.vocabulary.allYear" tag="p" :plural="term.count">
          <template #count>
            <b>{{ fmt(term.count) }}</b>
          </template>
        </i18n-t>
        <div v-if="dictionary && shared" class="byline">
          <span v-for="(p, i) in pair" :key="p.memberId">
            <em :title="p.name" class="truncate">{{ p.name }}</em>
            {{ t('browser.report.highlights.mentions', { count: fmt(dictionary.counts[i]) }, dictionary.counts[i]) }}
          </span>
        </div>
        <button v-else-if="dictionary" type="button" class="back truncate" @click="reset">
          ↶ {{ t('browser.report.vocabulary.back', { word: dictionary.word }) }}
        </button>
      </div>
    </div>
    <div class="data">
      <WordMonths
        v-if="term.months.length"
        :key="term.word"
        :report="report"
        :term="term"
        :expanded="false"
        :short-list="words.length <= 5"
      />
      <div class="ranking" :class="{ short: words.length <= 5 }">
        <button
          v-for="w in words.slice(0, 5)"
          :key="w.word"
          type="button"
          :title="w.word"
          :aria-pressed="w.word === term.word"
          @click="chosenWord = w.word"
        >
          <small>{{ rank(w.count) }}.</small>
          <b class="truncate">{{ w.word }}</b>
          <span v-if="words.length <= 5">{{ fmt(w.count) }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.ink {
  --paper: #fff2d4;
  --fire: #bb2b0c;
  position: absolute;
  inset: 0;
  margin: auto;
  width: min(100%, 78cqh);
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  font-family: var(--serif);
  text-align: left;
  line-height: 1.2;
}
header,
.data {
  width: var(--measure);
  margin: auto;
}
.masthead,
h2,
.switch {
  display: flex;
  align-items: center;
  gap: 0.47em;
}
.masthead {
  text-wrap: balance;
  justify-content: space-between;
}
h2 {
  font-weight: 900;
  font-size: clamp(16px, 4.9 * var(--u), 26px);
}
h2 b,
header p b {
  font-size: 1.55em;
  font-style: italic;
  color: var(--fire);
  line-height: 1;
}
header p {
  margin: 0.4em 0;
  font-weight: 700;
  font-size: var(--note);
  text-wrap: pretty;
}
.switch span,
h2 b {
  white-space: nowrap;
}
.switch {
  flex: none;
  font: 600 13px/1.3 system-ui;
  min-height: 38px;
  color: #2e295e;
}
.switch span {
  color: var(--fire);
}
button {
  cursor: pointer;
}
button:focus-visible {
  outline: 2px solid;
}
.overprint {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  container-type: size;
}
.bands,
.cloud,
.overprint::after {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.bands path {
  mix-blend-mode: multiply;
}
.overprint::after {
  content: '';
  pointer-events: none;
  background: url("data:image/svg+xml,%3Csvg width='170' height='170' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.65' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Cpath fill='%23fff' d='M0 0H170V170H0z' filter='url(%23n)'/%3E%3C/svg%3E");
  mix-blend-mode: overlay;
  opacity: 0.95;
  filter: contrast(1.75);
  mask-image: linear-gradient(transparent, #000 15% 84%, transparent);
}
.cloud {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: repeat(2, 14%) 1fr repeat(2, 14%);
  padding: 0 2%;
}
.cloud button {
  --lift: 0%;
  display: grid;
  place-items: center;
  min-width: 0;
  color: var(--paper);
  transform: translateY(var(--lift)) rotate(-5deg) skew(-6deg);
  font-size: min(calc((6cqw + 6cqw * var(--scale))), calc(28cqw / var(--chars)), 10cqh);
  font-weight: 900;
  text-shadow: 0 1px 3px #2c104786;
}
.cloud button span {
  max-width: 100%;
}
.cloud button:nth-child(n + 7) {
  grid-row: 4;
}
.cloud button:nth-child(n + 10) {
  grid-row: 5;
}
.cloud button:nth-child(1),
.cloud button:nth-child(3) {
  --lift: 40%;
}
.cloud button:nth-child(2),
.cloud button:nth-child(11) {
  color: #301858;
  text-shadow:
    0 0 6px #ffeccc,
    0 1px 3px #fff;
}
.cloud button:nth-child(4),
.cloud button:nth-child(6) {
  --lift: 19%;
}
.cloud button:nth-child(5),
.cloud button:nth-child(8) {
  color: #ffbfa0;
}
.cloud button:nth-child(7),
.cloud button:nth-child(9) {
  --lift: -22%;
}
.cloud button:nth-child(10),
.cloud button:nth-child(12) {
  --lift: -43%;
}
.cloud button[aria-pressed='true'] span,
.cloud button:hover span {
  text-decoration: underline;
  text-decoration-thickness: 0.05em;
  text-underline-offset: 0.08em;
}
.focus {
  position: absolute;
  inset: 28% 6% 27%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  color: var(--paper);
  text-align: center;
  pointer-events: none;
}
.focus h3 {
  font-weight: 900;
  font-size: clamp(22px, min(calc(76cqw / var(--letters)), 28.5cqh), 176px);
  max-width: 100%;
  transform: skew(-6deg);
  line-height: 1.04;
  padding-inline: 0.06em;
  letter-spacing: -0.05em;
  -webkit-text-stroke: 0.016em;
}
.focus p {
  font-weight: 700;
  font-size: min(6.55cqw, 5.35cqh);
  line-height: 1.2;
  margin-top: 1.5cqh;
}
.focus p b {
  font-size: 1.52em;
  font-style: italic;
  color: #ff8052;
  vertical-align: -0.05em;
}
.byline,
.back {
  font: 600 clamp(12px, min(4.1cqw, 4.2cqh), 20px)/1.35 system-ui;
  border-top: 1px solid #ffefd591;
  padding-top: 0.32em;
  margin-top: 0.24em;
  max-width: 98%;
}
.byline,
.byline span {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 1em;
  min-width: 0;
}
.byline span {
  gap: 0.3em;
  white-space: nowrap;
}
.byline em {
  font-style: normal;
}
.back {
  pointer-events: auto;
  min-height: 34px;
}
.data :deep(.timeline) {
  margin: 0;
}
.data :deep(.bar i) {
  width: 54%;
  border-radius: 1px;
  background: linear-gradient(#40154a, #79415d);
}
.data :deep(.marked .bar i) {
  background: linear-gradient(#142470, #4556ac);
}
.data :deep(.marked) {
  color: #252e7a;
}
.data :deep(.readout) {
  margin-top: 5px;
  text-align: center;
  font-size: max(12px, 0.9 * var(--note));
}
.ranking {
  display: flex;
  justify-content: space-between;
  margin-top: 0.45cqh;
  gap: 0.25em;
  border-top: 1px solid #45275647;
}
.ranking button {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.2em;
  min-height: 37px;
  font-size: var(--note);
}
.ranking small {
  font-style: italic;
  font-size: 1em;
}
.ranking button[aria-pressed='true'] {
  color: var(--fire);
  text-decoration: underline;
  text-underline-offset: 0.24em;
}
.ranking.short button {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
}
.ranking span {
  grid-column: span 2;
  font-size: 0.92em;
}
@media (prefers-reduced-motion: no-preference) {
  .bands path {
    animation: press 1.07s 0.46s cubic-bezier(0.4, 0.57, 0.22, 1) backwards;
    --from: -94%;
  }
  .bands path + path {
    --from: 94%;
  }
  .cloud {
    animation: register 0.73s 0.82s backwards;
  }
  .cloud button {
    animation: register 0.65s calc(0.02s + var(--rank) * 0.035s) cubic-bezier(0.2, 0.72, 0.2, 1) backwards;
  }
  .focus {
    animation: register 0.71s 1.08s ease-out backwards;
  }
  .focus h3 {
    animation: impress 0.5s cubic-bezier(0.22, 0.71, 0.2, 1);
  }
  .data {
    animation: register 0.62s 1.14s ease-out backwards;
  }
}
@keyframes press {
  from {
    transform: translateX(var(--from)) rotate(6deg);
  }
}
@keyframes impress {
  from {
    opacity: 0;
    scale: 0.76;
    filter: blur(4px);
  }
}
@keyframes register {
  from {
    opacity: 0;
    translate: 0 10px;
  }
}
@container (height<700px) {
  .masthead h2 {
    font-size: 15px;
  }
  .masthead {
    align-items: baseline;
  }
  .masthead h2 b {
    font-size: 1.2em;
  }
  .switch {
    min-height: 30px;
    font-size: 12px;
  }
  header p {
    font-size: 12px;
    margin: 0.1em 0;
  }
  .data :deep(.histogram) {
    height: 8.5cqh;
  }
  .ranking button {
    min-height: 29px;
  }
  .focus p {
    font-size: clamp(14px, 4cqw, 20px);
  }
  .focus h3 {
    font-size: min(24.5cqh, calc(76cqw / var(--letters)));
  }
}
@container (aspect-ratio > 1/1) {
  .ink {
    width: 95%;
    max-width: 880px;
    grid-template-columns: 52% 46%;
    gap: 2%;
    grid-template-rows: auto 1fr;
  }
  .overprint {
    grid-area: 1/1/3/2;
    align-self: stretch;
  }
  header,
  .data {
    width: 100%;
  }
  .data :deep(.histogram) {
    height: 15cqh;
  }
  .switch {
    flex-shrink: 1;
    font-size: 11px;
  }
  .ink {
    overflow: clip;
  }
  h2 {
    flex-wrap: wrap;
  }
  .focus p {
    font-size: 13px;
  }
  .focus h3 {
    font-size: min(17cqh, calc(70cqw / var(--letters)));
  }
  .byline {
    font-size: 11px;
  }
  .cloud button {
    font-size: min(calc(28cqw / var(--chars)), 8cqh);
  }
}
</style>
