<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const { pair, segments, language } = report
const fmt = (n: number) => n.toLocaleString(language)
const voices = pair.map((p) => report.voices.find((v) => v.memberId === p.memberId)!)
const daily = voices.some((v) => v.openings > 0)
const both = segments && pair.every((p) => p.starts > 0)
const title = both
  ? 'browser.report.exchangeStats.bothStart'
  : segments
    ? 'browser.report.exchangeStats.ends'
    : daily
      ? 'browser.report.opener'
      : 'browser.report.talkers'
const rows = segments
  ? [
      { label: 'first', total: segments, values: pair.map((p) => p.starts) },
      { label: 'last', total: segments, values: pair.map((p) => p.ends) },
    ]
  : [
      ...(daily ? [{ label: 'dailyFirst', total: report.activeDays, values: voices.map((v) => v.openings) }] : []),
      { label: 'messageTotal', total: report.total, values: voices.map((v) => v.messageCount) },
    ]
const edges = rows.map(({ label, total, values }) => {
  const digits = Math.max(...values.map((v) => fmt(v).length))
  const minor = Math.min(...values) / total
  return {
    label: t('browser.report.exchangeStats.' + label),
    values,
    total,
    unknown: total - values[0] - values[1],
    outside: minor < 0.23 || minor * 320 < digits * 14,
    size: Math.min(0.87, minor * 1.34) / digits,
  }
})
</script>
<template>
  <div class="exchange" :class="{ foreign: !language.startsWith('zh') }">
    <svg class="ribbons" viewBox="0 0 400 780" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="open-ink" x1="0" x2="1">
          <stop stop-color="#3157d9" stop-opacity=".04" />
          <stop offset=".37" stop-color="#2b38a7" />
          <stop offset=".57" stop-color="#ffddb2" />
          <stop offset=".72" stop-color="#ff671e" />
          <stop offset="1" stop-color="#fb460c" stop-opacity=".78" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#open-ink)">
        <path
          v-for="j in 46"
          :key="j"
          pathLength="1"
          :opacity="0.26 + 0.24 * Math.sin(j * 0.91)"
          :style="{ '--i': j }"
          :d="`M85 ${j * 0.12} C${425 + j} ${9 + j * 2.17} ${464 - j * 1.94} ${131 + j * 0.82} 234 272 S 79 ${277 + j * 0.52} -75 ${337 + j * 0.4}`"
        />
        <path
          v-for="j in 37"
          :key="'b' + j"
          pathLength="1"
          opacity=".42"
          :style="{ '--i': j }"
          :d="`M -21 ${318 + j * 0.57} Q 118 ${217 + j * 1.85} 229 274 C 272 ${290 - j * 0.64} 351 ${208 + j * 1.83} 456 ${184 + j * 2.38}`"
        />
        <path
          v-for="j in 39"
          :key="'c' + j"
          :style="{ '--i': j }"
          pathLength="1"
          opacity=".32"
          transform="translate(400 0) scale(-1 1)"
          :d="`M -25 ${807 + j * 1.3} Q 0 ${712 + j * 1.7} 145 694 T 435 ${630 + j * 1.3}`"
        />
      </g>
    </svg>
    <header>
      <small>{{ t(segments || daily ? 'browser.report.chapters.voices' : 'browser.report.chapters.speakers') }}</small>
      <h2 :class="{ alternate: !both }">{{ t(title) }}</h2>
      <i18n-t v-if="segments" tag="p" scope="global" keypath="browser.report.exchangeStats.inYear">
        <template #count>
          <b>{{ fmt(segments) }}</b>
        </template>
      </i18n-t>
      <p v-else>{{ t('browser.sessions.messages', { count: fmt(report.total) }, report.total) }}</p>
    </header>
    <div class="edges">
      <div
        v-for="(edge, row) in edges"
        :key="edge.label"
        class="edge"
        :class="{ outside: edge.outside }"
        :style="{ '--row': row, '--size': edge.size }"
      >
        <h3>
          <span class="truncate">{{ pair[0].name }}</span>
          <span class="label">{{ edge.label }}</span>
          <span class="truncate">{{ pair[1].name }}</span>
        </h3>
        <div class="portions">
          <div
            v-for="(value, i) in edge.values"
            :key="pair[i].memberId"
            class="portion"
            :style="{ width: (100 * value) / edge.total + '%' }"
          >
            <i v-if="value" aria-hidden="true" />
            <b :aria-label="pair[i].name + ' ' + fmt(value)">{{ fmt(value) }}</b>
          </div>
          <i
            v-if="edge.unknown"
            class="unassigned"
            :style="{ width: (100 * edge.unknown) / edge.total + '%', left: (100 * edge.values[0]) / edge.total + '%' }"
          />
        </div>
        <small v-if="edge.unknown" class="neutral">
          {{
            t(
              segments ? 'browser.report.exchangeStats.unclear' : 'browser.report.exchangeStats.noTextFirst',
              { count: fmt(edge.unknown) },
              edge.unknown
            )
          }}
        </small>
      </div>
    </div>
    <p class="foot">
      {{
        segments
          ? t('browser.report.exchangeStats.edgeNote')
          : daily
            ? t('browser.report.openerRule')
            : t('browser.report.participants', { count: fmt(report.memberCount) }, report.memberCount)
      }}
    </p>
  </div>
</template>
<style scoped>
.exchange {
  --blue: #142f9a;
  --rust: #ba360e;
  width: var(--measure);
  height: 100%;
  position: relative;
  display: grid;
  grid-template-rows: 40% minmax(0, 1fr) auto;
  text-align: left;
  color: #130e0b;
  line-height: 1.2;
  isolation: isolate;
}
.ribbons,
.exchange:after {
  position: absolute;
  pointer-events: none;
  inset: 0 -13%;
  width: 126%;
  height: 100%;
  z-index: -1;
}
.ribbons {
  mask-image: linear-gradient(transparent, #000 14% 37%, transparent 45% 69%, #000 85%, transparent);
}
.ribbons path {
  stroke-width: 2.3;
}
.exchange:after {
  content: '';
  z-index: 1;
  background: url('./paper-grain.svg');
  mix-blend-mode: overlay;
  filter: contrast(1.8);
  opacity: 0.55;
  mask-image: linear-gradient(transparent, #000 18% 88%, transparent);
}
header {
  align-self: center;
}
header small {
  font-weight: 850;
  font-size: var(--note);
}
h2 {
  margin: 0.3em 0 0.24em;
  white-space: pre-line;
  font-size: min(14.5 * var(--u), 8.1cqh);
  font-weight: 975;
  letter-spacing: -0.075em;
  line-height: 1.07;
  -webkit-text-stroke: 0.035em;
}
h2.alternate,
.foreign h2 {
  font-size: min(10.4 * var(--u), 5.35cqh);
  text-wrap: balance;
  letter-spacing: -0.048em;
  max-width: 88%;
}
header p {
  text-shadow:
    0 0 6px #fff2d7,
    0 1px 4px #fff2d7;
  font-size: min(5.5 * var(--u), 3.1cqh);
  font-weight: 800;
}
header p b {
  font-weight: 950;
  font-size: 1.38em;
  color: var(--rust);
  letter-spacing: -0.06em;
}
.edges {
  display: grid;
  grid-auto-rows: minmax(0, 1fr);
  padding-block: 1.5cqh;
  gap: 2cqh;
}
.edge {
  --delay: calc(0.83s + var(--row) * 0.4s);
  display: flex;
  flex-direction: column;
  gap: min(1cqh, 8px);
  position: relative;
  min-width: 0;
}
h3 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 3%;
  font-weight: 830;
  font-size: clamp(15px, 5 * var(--u), 25px);
  align-items: center;
}
h3 span:first-child {
  color: var(--blue);
}
h3 span:last-child {
  text-align: right;
  color: var(--rust);
}
.label {
  display: flex;
  align-items: center;
  font-size: 0.9em;
  gap: 0.7em;
}
.label:after,
.label:before {
  content: '';
  width: 7cqw;
  height: 1px;
  background: #4a362e70;
}
.foreign .label:after,
.foreign .label:before {
  width: 2cqw;
}
.portions {
  position: relative;
  display: flex;
  justify-content: space-between;
  width: 107%;
  margin-left: -3.5%;
  min-height: 0;
  flex: 1;
  max-height: 17cqh;
  container-type: size;
}
.portion {
  display: grid;
  place-items: center;
  text-align: center;
  color: var(--blue);
  --paint: #142685;
  --glow: #4867cf;
}
.portion:nth-child(2) {
  color: var(--rust);
  --paint: #c83400;
  --glow: #fd741f;
}
.portion i {
  position: absolute;
  width: inherit;
  height: 100%;
  left: 0;
  transform-origin: left;
  background: radial-gradient(ellipse 84% 77% at 60% 53%, var(--paint) 27%, var(--glow) 78%);
  border-radius: 50% 20% 20% 50%/69% 30% 30% 69%;
}
.portion:nth-child(2) i {
  left: auto;
  right: 0;
  transform-origin: right;
  border-radius: 20% 50% 50% 20%/30% 69% 69% 30%;
}
.portion i:after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 1%;
  width: 20%;
  height: 23%;
  background: var(--glow);
  clip-path: polygon(0 100%, 40% 0, 100% 42%);
}
.portion:nth-child(2) i:after {
  left: auto;
  right: 1%;
  transform: scaleX(-1);
}
.portion b {
  position: relative;
  color: #fff5d9;
  font: 900 min(79cqh, calc(100cqw * var(--size)))/1 system-ui;
  letter-spacing: -0.055em;
  text-shadow: 0 1px 10px #2e12222e;
}
.outside .portions {
  align-items: flex-end;
}
.outside .portion:nth-child(n) i,
.outside .unassigned {
  bottom: 6%;
  height: 28%;
  border-radius: 50px;
}
.outside .portion i:after {
  display: none;
}
.outside .portion b {
  position: absolute;
  top: 0;
  left: 0;
  color: inherit;
  font-size: min(60cqh, 15cqw);
  text-shadow: none;
}
.outside .portion:nth-child(2) b {
  left: auto;
  right: 0;
}
.unassigned {
  position: absolute;
  align-self: center;
  background: #958884;
  height: 58%;
  border-radius: 1em;
}
.neutral {
  align-self: center;
  color: #4a3536;
  font: 600 clamp(12px, 1.75cqh, 16px)/1.12 system-ui;
}
.foot {
  text-shadow:
    0 0 6px #fff2d7,
    0 1px 3px #fff2d7;
  color: #4d382c;
  font-size: var(--note);
  line-height: 1.35;
  text-wrap: pretty;
  padding: 0.7cqh 0;
}
@container (height<670px) {
  .label:after,
  .label:before {
    width: 3cqw;
  }
  .edges {
    padding: 1.2cqh 0;
    gap: 1.6cqh;
  }
  .edge {
    gap: 0.8cqh;
  }
  h2 {
    font-size: 6.9cqh;
  }
  .foot {
    font-size: 12px;
  }
  .foreign h2 {
    font-size: 4.6cqh;
  }
}
@container (aspect-ratio>1/1) {
  .exchange {
    width: 100%;
    max-width: 880px;
    grid-template-columns: 40% 53%;
    grid-template-rows: 1fr auto;
    gap: 1cqh 7%;
  }
  .edges {
    grid-area: 1/2/3/3;
  }
  .ribbons {
    width: 49%;
    left: -4%;
    opacity: 0.46;
  }
  h2 {
    font-size: min(7.45cqw, 11cqh);
  }
  h2.alternate,
  .foreign h2 {
    font-size: min(4.5cqw, 7cqh);
    max-width: 100%;
  }
  .foot {
    font-size: 12px;
  }
  .label:before,
  .label:after {
    display: none;
  }
  .portions {
    max-height: 24cqh;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .ribbons path {
    stroke-dasharray: 1;
    animation: fly 1.34s calc(0.22s + var(--i) * 0.012s) cubic-bezier(0.16, 0.58, 0.24, 1) backwards;
  }
  header h2,
  header p,
  h3,
  .neutral {
    animation: enter 0.61s var(--delay, 0.41s) backwards;
  }
  header p {
    --delay: 0.69s;
  }
  .portion i,
  .unassigned {
    animation: stretch 0.82s var(--delay) cubic-bezier(0.19, 0.67, 0.21, 1) backwards;
  }
  .portion b {
    animation: snap 0.55s calc(var(--delay) + 0.29s) cubic-bezier(0.2, 0.8, 0.3, 1.15) backwards;
  }
}
@keyframes fly {
  from {
    stroke-dashoffset: 1;
  }
}
@keyframes enter {
  from {
    opacity: 0;
    transform: translateY(0.54em);
  }
}
@keyframes stretch {
  from {
    scale: 0.02 0.56;
    opacity: 0;
  }
}
@keyframes snap {
  from {
    opacity: 0;
    scale: 0.3;
  }
}
</style>
