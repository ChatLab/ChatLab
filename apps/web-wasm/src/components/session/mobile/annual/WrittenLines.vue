<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const { language, year, characters, longMessages } = report
const fmt = (value: number) => value.toLocaleString(language)
const written = report.months.filter((m) => m.characters)
const months = written.length <= 2 ? written : report.months
const longest = Math.max(...months.map((m) => m.characters))
const month = (m: number) => new Date(year, m).toLocaleDateString(language, { month: 'short' })
const [first, last] = t('browser.report.expression.keepWriting').split('\n')
const comma = first.match(/[，、]$/)?.[0]
// Vary the gaps between the specks, never the measured endpoints.
const dust = Array.from({ length: 95 }, (_, i) => [
  i * 2.35,
  Math.sin(i * 71) * Math.min(i, 62) * 0.49 + Math.sin(i * 0.41) * 6,
  0.26 + (i % 7) / 9,
])
</script>
<template>
  <div
    class="manuscript"
    :class="{ compact: months.length <= 2, foreign: !language.startsWith('zh') }"
    :style="{ '--digits': fmt(characters).length }"
  >
    <svg class="flourish" viewBox="0 0 340 710" preserveAspectRatio="none" fill="none" aria-hidden="true">
      <defs>
        <g id="sweep-dust">
          <circle
            v-for="([x, y, r], i) in dust"
            :key="i"
            :cx="x"
            :cy="y + Math.sin(x * 0.03) * 8"
            :r="r"
            :opacity="0.18 + i * 0.004"
          />
        </g>
        <g id="dial-dust">
          <circle
            v-for="([x, y, r], i) in dust"
            :key="i"
            :cx="x * 0.7"
            :cy="y + Math.sin(x * 0.023) * 22"
            :r="r * 0.64"
            fill="#a9aeff"
            :opacity="0.72 - i * 0.006"
          />
        </g>
        <g id="tip-dust">
          <circle
            v-for="([x, y, r], j) in dust.slice(0, 47)"
            :key="j"
            :cx="x * 0.42"
            :cy="y * 0.46"
            :r="r * 0.78"
            fill="#ffc576"
            :opacity="0.89 - j * 0.017"
          />
        </g>

        <linearGradient id="pen" x1="0" y1="0" x2="0" y2="1">
          <stop stop-color="#ffce86" stop-opacity=".4" />
          <stop offset=".37" stop-color="#fec490" stop-opacity=".26" />
          <stop offset=".9" stop-color="#927ec7" stop-opacity=".16" />
          <stop offset="1" stop-color="#907deb" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M-32 271 C-35 325 153 305 151 354 S8 410 57 460 S202 490 153 550 S-90 615 123 737"
        stroke="url(#pen)"
        pathLength="1"
        stroke-width=".7"
      />
      <g transform="translate(140 732) rotate(-16)">
        <g v-for="n in 4" :key="n" :transform="`translate(${n * 10},${n * 3}) rotate(${n * 2})`">
          <use href="#sweep-dust" :fill="n === 2 ? '#ffcb83' : '#8483ec'" />
        </g>
      </g>
    </svg>
    <header>
      <svg class="halo" viewBox="-100 -100 200 200" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="pen-light" x1="0" y1="0" x2="1" y2=".5">
            <stop stop-color="#ffbc61" stop-opacity="0" />
            <stop offset=".5" stop-color="#ffbb6e" />
            <stop offset=".72" stop-color="#fff0d2" />
            <stop offset="1" stop-color="#778aff" />
          </linearGradient>
        </defs>
        <circle r="69" stroke="#798efe" stroke-width="4" opacity=".22" />
        <path
          d="M-69 0A69 69 0 1 1 69 0V.1A69 69 0 0 1 31 61"
          stroke="url(#pen-light)"
          stroke-width="11"
          stroke-dasharray="1.8 6.2 1.1 5.8"
        />
        <path d="M-61 -31 A69 69 0 0 1 0 -69" stroke="#ffbd78" stroke-dasharray="2 13" stroke-width="18" />
        <g v-for="n in 2" :key="n" :transform="`rotate(${140 + n * 10}) translate(-85,-50)`">
          <use href="#dial-dust" />
        </g>
        <path d="M-8 34Q-2 1 35 -36Q-1 -2 -8 34Z" stroke="#ffd994" stroke-width=".85" />
        <circle cx="-8" cy="34" r="3" fill="#ffe5c2" />
      </svg>
      <h2>
        {{ comma ? first.slice(0, -1) : first }}
        <i v-if="comma">{{ comma }}</i>
        <br />
        {{ last }}
        <svg class="stroke" aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 240 23">
          <path d="M239 0 Q228 9 151 11 T-3 23" fill="none" stroke="#ffcb89" stroke-width=".7" pathLength="1" />
        </svg>
      </h2>
      <div class="total">
        <span>{{ t('browser.report.expression.totalWritten') }}</span>
        <i18n-t keypath="browser.report.expression.characters" scope="global">
          <template #count>
            <strong>{{ fmt(characters) }}</strong>
          </template>
        </i18n-t>
      </div>
      <p>
        <i18n-t keypath="browser.report.expression.longMessages" scope="global" :plural="longMessages">
          <template #n>
            <b>{{ fmt(longMessages) }}</b>
          </template>
        </i18n-t>
      </p>
    </header>
    <div class="lines">
      <div v-for="(m, i) in months" :key="m.month" class="line" :style="{ '--i': i }">
        <span>{{ month(m.month) }}</span>
        <div class="ink" aria-hidden="true">
          <div v-if="m.characters" class="script" :style="{ width: (m.characters / longest) * 100 + '%' }">
            <svg viewBox="-9 -20 50 28" width="50" height="28">
              <path d="M-18 0 Q-1 1 0-4" stroke="#ffda8c" fill="none" stroke-width="1.4" />
              <g transform="translate(0,-4) rotate(-16)">
                <use href="#tip-dust" />
              </g>
            </svg>
          </div>
        </div>
        <b>{{ m.characters ? fmt(m.characters) : '—' }}</b>
      </div>
    </div>
    <p class="note">{{ t('browser.report.expression.byMonth') }}</p>
  </div>
</template>
<style scoped>
.manuscript {
  position: relative;
  isolation: isolate;
  width: var(--measure);
  height: 100%;
  min-width: 0;
  display: grid;
  grid-template-rows: auto 1fr auto;
  text-align: left;
  font: 500 var(--note)/1.35 var(--serif);
  color: #fff2da;
  padding-block: 3.5cqh 2cqh;
}
.flourish {
  position: absolute;
  inset: 0;
  z-index: -1;
  width: 100%;
  height: 100%;
  overflow: visible;
  mask-image: linear-gradient(black 93%, transparent);
  pointer-events: none;
}
.stroke {
  position: absolute;
  right: 0;
  top: 99%;
  width: 118%;
  height: min(2.65cqh, 22px);
  opacity: 0.64;
}
.stroke path,
.flourish > path {
  stroke-dasharray: 1;
}
header {
  position: relative;
}
.halo {
  position: absolute;
  right: -8.8%;
  top: -3cqh;
  width: 49%;
  z-index: -1;
  filter: drop-shadow(0 0 5px #ff964ec7);
  mask-image: linear-gradient(48deg, transparent 6%, black 53%);
}
.halo > circle:first-of-type {
  filter: blur(4px);
}
h2 {
  position: relative;
  width: fit-content;
  font-size: calc(11.5 * var(--u));
  line-height: 1.14;
  letter-spacing: -0.03em;
  font-weight: 720;
  transform: skewX(-6deg);
  transform-origin: left bottom;
}
.foreign h2 {
  font-size: calc(7.8 * var(--u));
}
h2 i {
  display: inline-block;
  margin-left: -0.24em;
  color: #ffdd9e;
  text-shadow:
    0 0 7px #ff8c36,
    0 0 21px #f96900;
}
.total {
  font-size: 1.17em;
  margin-top: 4.1cqh;
  white-space: nowrap;
}
.total span {
  display: block;
  font-size: 0.86em;
}
.foreign .total {
  font-size: 1em;
}
.foreign strong {
  font-size: min(calc(15.4 * var(--u)), calc(97 * var(--u) / var(--digits)));
}
strong {
  font:
    italic 500 min(20 * var(--u), calc(116 * var(--u) / var(--digits)))/1.03 'Iowan Old Style',
    'Times New Roman',
    serif;
  letter-spacing: -0.06em;
  white-space: nowrap;
}
header p {
  margin-top: 0.55em;
  font-size: 1.05em;
}
header p b {
  font-size: 1.3em;
  color: #ffcf91;
}
.lines {
  display: grid;
  align-content: space-evenly;
  grid-template-columns: auto minmax(0, 1fr) auto;
  column-gap: 0.85em;
  padding-block: 1.8cqh;
}
.line {
  display: grid;
  grid-column: 1/-1;
  grid-template-columns: subgrid;
  align-items: center;
  font-size: 1.04em;
}
.line b {
  text-align: right;
  font:
    500 1.13em/1.14 'Iowan Old Style',
    'Times New Roman',
    serif;
  font-variant-numeric: tabular-nums;
}
.ink {
  position: relative;
  clip-path: inset(-32px -5px -20px -3px);
}
.script::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent 10%, #ffc15e88 89%, #ffdf94) bottom right / 100% 2px no-repeat;
  filter: drop-shadow(0 0 4px #ff9a3a);
}
.script {
  position: absolute;
  bottom: -4px;
  height: 9px;
  background:
    repeating-linear-gradient(
        90deg,
        #ffcd86 0 1px,
        transparent 1px 4px,
        #ffe6ae 4px 6px,
        transparent 6px 8px,
        #ffd580 8px 9px,
        transparent 9px 14px
      )
      bottom left / 100% 2px no-repeat,
    repeating-linear-gradient(90deg, #efac69 0 1px, transparent 1px 6px, #ffdb9677 6px 7px, transparent 7px 9px) left
      center/100% 1px no-repeat,
    repeating-linear-gradient(
        90deg,
        #fbc48797 3px 5px,
        transparent 5px 12px,
        #fdca829a 12px 13px,
        transparent 13px 16px
      )
      top left / 100% 1px no-repeat;
  transform-origin: left;
  filter: drop-shadow(0 0 3px #ff912dbf);
}
.line:nth-child(odd) .script {
  background-position:
    2px 100%,
    4px 50%,
    6px 0;
}
.script svg {
  position: absolute;
  left: 100%;
  bottom: -7px;
  translate: -9px;
  overflow: visible;
  mask-image: linear-gradient(to right, transparent, black 15%);
  filter: drop-shadow(0 0 3px #ff9825);
}
.note {
  color: #ddcfbd;
  font:
    400 max(0.92em, 12px)/1.4 system-ui,
    sans-serif;
}
.compact .lines {
  align-content: center;
  row-gap: 6cqh;
}
.compact .line {
  grid-template-columns: auto 1fr;
  font-size: 1.25em;
}
.compact .line b {
  font-size: 2em;
}
.compact .ink {
  grid-area: 2/1/3/3;
  margin-top: 0.75em;
  margin-right: 2em;
}
@container (height < 700px) {
  .manuscript {
    padding: 1.7cqh 0 0.6cqh;
  }
  .total {
    margin-top: 2.35cqh;
  }
  .lines {
    padding-block: 1.25cqh;
  }
  header p {
    margin-top: 0.23em;
  }
}
@container (width >= 520px) and (height<590px) {
  .manuscript {
    width: 100%;
    grid-template-columns: 44% 51%;
    grid-template-rows: auto auto;
    align-content: center;
    gap: 3cqh 5%;
    padding: 0;
  }
  .total strong {
    font-size: min(15 * var(--u), calc(100 * var(--u) / var(--digits)));
  }
  .lines {
    grid-area: 1/2/3/3;
    line-height: 1.1;
    padding: 0;
    align-self: center;
    height: calc(100cqh - 120px);
    column-gap: 0.6em;
  }
  .line {
    font-size: 1em;
  }
  .line b {
    font-size: 1em;
  }
  .halo {
    width: 42%;
    right: 0;
    top: -6%;
  }
  .total {
    font-size: 1em;
  }
  h2,
  .foreign h2 {
    font-size: var(--headline);
  }
  .flourish {
    display: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  h2 i {
    animation: land 0.9s 0.2s cubic-bezier(0.25, 0.54, 0.24, 1) backwards;
  }
  .halo {
    animation: remember 1.36s 0.17s cubic-bezier(0.18, 0.7, 0.18, 1) backwards;
  }
  .stroke path {
    animation: thread 0.56s 0.43s ease-out backwards;
  }
  .flourish > path {
    animation: thread 1.5s 0.9s ease-in-out backwards;
  }
  .total,
  header p {
    animation: write 0.53s 0.57s ease-out backwards;
  }
  header p {
    animation-delay: 0.73s;
  }
  .line {
    animation: write 0.48s calc(0.79s + var(--i) * 0.074s) ease-out backwards;
  }
  .script {
    animation: ink 0.68s calc(0.8s + var(--i) * 0.074s) cubic-bezier(0.18, 0.6, 0.21, 1) backwards;
  }
  .note {
    animation: write 0.48s 1.78s ease-out backwards;
  }
  @keyframes land {
    from {
      transform: translate(9cqw, 28cqh) scale(1.7);
    }
  }
  @keyframes remember {
    from {
      transform: translate(-20%, 72%) rotate(-60deg) scale(1.7);
      opacity: 0.05;
    }
  }
  @keyframes thread {
    from {
      stroke-dashoffset: 1;
    }
  }
  @keyframes write {
    from {
      opacity: 0;
      translate: 0 6px;
    }
  }
  @keyframes ink {
    from {
      transform: scaleX(0);
    }
  }
}
</style>
