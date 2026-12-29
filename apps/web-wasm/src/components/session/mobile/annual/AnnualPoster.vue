<script setup lang="ts">
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
import print from './season-print.webp'

const { report, name, dates, title, peak } = defineProps<{
  report: AnnualReport
  name: string
  dates: string
  title: string
  peak: string
}>()
const { t } = useI18n()
const { language, months, peakMonth, total, activeDays, characters, images, voices } = report
const fmt = (n: number) => n.toLocaleString(language)
const facts: [string, number][] = [
  ['active', activeDays],
  ['chars', characters],
  images ? ['images', images] : ['daily', Math.round(total / activeDays)],
]
const stamp =
  report.tenThousand &&
  dayjs(report.tenThousand).toDate().toLocaleDateString(language, { month: 'short', day: 'numeric' })
const outline = 'M-75 0C-75-39-43-65 0-65S75-39 75 0 43 65 0 65Q-14 65-26 62L-67 70L-57 42Q-75 26-75 0Z'
// Each season has its own band of the print. Empty months leave the ink visible.
const positions = [
  [12, 63, -9],
  [18, 31, -12],
  [30, 53, -13],
  [39, 19, -8],
  [49, 45, -11],
  [32, 79, -11],
  [54, 73, -6],
  [70, 56, -16],
  [72, 80, -9],
  [87, 67, -16],
  [86, 35, -14],
  [69, 18, -10],
]
const colors = ['#197be9', '#ff6568', '#00bcb5', '#ff8126', '#197be9']
const bubbles = months
  .filter((m) => m.count)
  .map(({ month, count }, i, list) => {
    const [x, y, turn] = positions[month]
    return {
      month,
      style: {
        '--x': (list.length === 1 ? 50 : x) + '%',
        '--y': (list.length === 1 ? 50 : y) + '%',
        '--turn': turn + 'deg',
        '--ink': colors[Math.floor((month + 1) / 3)],
        '--size': 0.19 + 0.81 * Math.sqrt(count / peakMonth.count),
        '--i': i,
        '--column': ((Math.floor(month / 2) + 0.5) * 100) / 6 + '%',
        '--row': (month % 2 === 0 ? 70 : 30) + '%',
      },
    }
  })
</script>

<template>
  <div class="receipt">
    <article class="poster" :lang="language">
      <header>
        <strong>ChatLab</strong>
        <span>{{ report.year }} · {{ t('browser.report.cover') }}</span>
      </header>
      <div class="ident">
        <h2 class="truncate">{{ name }}</h2>
        <span>{{ dates }}</span>
      </div>
      <i18n-t keypath="browser.sessions.messages" tag="p" scope="global" class="number" :plural="total">
        <template #count>
          <b :style="{ '--digits': fmt(total).length }">{{ fmt(total) }}</b>
        </template>
      </i18n-t>
      <p class="hand">
        {{ t(voices.length > 1 && activeDays > 1 ? 'browser.report.receipt.close' : 'browser.report.receipt.keep') }}
        <svg viewBox="0 0 280 28" aria-hidden="true">
          <path
            d="M1 25Q29 5 63 6Q68 7 49 19Q100 1 210 4Q238 4 275 8"
            pathLength="1"
            fill="none"
            stroke="currentColor"
            stroke-width="2.4"
          />
        </svg>
      </p>
      <div class="print" aria-hidden="true">
        <img :src="print" alt="" />
        <svg v-for="bubble in bubbles" :key="bubble.month" :style="bubble.style" viewBox="-80 -70 160 145">
          <defs>
            <pattern :id="'speckle-' + bubble.month" width="12" height="11" patternUnits="userSpaceOnUse">
              <path fill="#fff5e2" d="M1 1h2v2H1zm5 5h3v3H6zm3-5h1v2H9zm-8 7h1v2H1z" />
            </pattern>
            <linearGradient :id="'tint-' + bubble.month" x1="0" y1="0" x2="0.9" y2="0.35">
              <stop stop-color="#fff5e2" stop-opacity=".69" />
              <stop offset="1" stop-color="#fff5e2" stop-opacity="0" />
            </linearGradient>
          </defs>
          <path :d="outline" stroke="#fff5e2" stroke-width="4" />
          <path :d="outline" :fill="'url(#tint-' + bubble.month + ')'" />
          <path :d="outline" :fill="'url(#speckle-' + bubble.month + ')'" opacity=".73" />
          <ellipse v-for="x in [-5, 31]" :key="x" :cx="x" cy="-16" rx="7" ry="14" fill="#071b3e" />
        </svg>
      </div>
      <small>{{ t('browser.report.receipt.legend') }}</small>
      <dl>
        <div v-for="[label, value] in facts" :key="label">
          <dt>{{ t('browser.report.receipt.' + label, value) }}</dt>
          <dd :style="{ '--digits': fmt(value).length }">{{ fmt(value) }}</dd>
        </div>
      </dl>
      <div v-if="stamp" class="stamp">{{ t('browser.report.receipt.stamp', { date: stamp, count: fmt(10000) }) }}</div>
      <footer>
        <b v-if="voices.length > 1">{{ title }}</b>
        <span>{{ peak }}</span>
      </footer>
      <div class="edge" aria-hidden="true"></div>
    </article>
  </div>
</template>

<style scoped>
.receipt {
  container-type: size;
  width: min(100%, max(280px, 94 * var(--u)));
  max-height: min(168cqw, 745px);
  min-height: 260px;
  flex: 1;
  box-shadow: 0 12px 30px #53281519;
}
.poster {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: #fff3df;
  color: #071b3e;
  font-family: 'Times New Roman', var(--serif);
  font-weight: 700;
  text-align: left;
  padding-top: 2.2cqh;
  font-size: clamp(11px, min(4cqw, 2.65cqh), 18px);
  line-height: 1.22;
  position: relative;
}
.poster::after {
  content: '';
  position: absolute;
  inset: 0;
  background: url(./paper-grain.svg);
  mix-blend-mode: multiply;
  opacity: 0.16;
  pointer-events: none;
}
.poster > *:not(.print, .edge) {
  margin-inline: 5%;
}
header,
.ident,
footer {
  display: flex;
  align-items: center;
  gap: 0.72em;
  white-space: nowrap;
}
header strong {
  font-size: 1.27em;
  font-weight: 900;
  letter-spacing: -0.04em;
}
header::after {
  content: '';
  height: 1px;
  background: currentColor;
  flex: 1;
}
.ident {
  margin-top: 0.75cqh;
  margin-bottom: 1.25cqh;
}
h2,
footer b {
  font-size: 1.72em;
  line-height: 1.2;
  font-weight: 900;
}
header span,
.ident span,
footer b + span {
  border-left: 1px solid;
  padding-left: 0.72em;
}
.number {
  font-size: min(8cqw, 5.6cqh);
  display: flex;
  align-items: baseline;
  gap: 1.7cqw;
  white-space: nowrap;
  line-height: 1;
}
.number b,
dd {
  font-family: 'Times New Roman', serif;
  font-style: italic;
  font-weight: 900;
  font-variant-numeric: lining-nums;
  letter-spacing: -0.07em;
  line-height: 0.82;
}
.number b {
  font-size: min(31cqw, 18cqh, calc(148cqw / var(--digits)));
  margin-left: -0.035em;
  -webkit-text-stroke: 0.014em;
}
.number:is(:lang(en), :lang(ja)) {
  font-size: min(5.4cqw, 4.3cqh);
}
.number:lang(ja) b {
  font-size: min(25cqw, 17cqh, calc(110cqw / var(--digits)));
}
.hand {
  align-self: center;
  font:
    700 min(6.75cqw, 4.7cqh)/1.44 'Kaiti SC',
    'STKaiti',
    'KaiTi',
    var(--serif);
  transform: rotate(-4deg) skewX(-6deg);
  position: relative;
  z-index: 1;
  margin-top: 1cqh;
  white-space: nowrap;
}
.hand:lang(en) {
  font:
    italic 700 min(6cqw, 4.45cqh)/1.4 'Baskerville',
    serif;
}
.hand:lang(ja) {
  font-size: min(4.7cqw, 3.65cqh);
}
.hand svg {
  position: absolute;
  left: 2%;
  top: 88%;
  width: 74%;
  color: #fe6967;
}
.hand path {
  stroke-dasharray: 1;
}
.print {
  position: relative;
  container-type: size;
  flex: 1;
  min-height: 0;
}
.print img {
  width: 100%;
  height: 100%;
  mix-blend-mode: multiply;
  mask-image: linear-gradient(transparent, #000 13% 87%, transparent);
}
.print svg {
  position: absolute;
  top: var(--y);
  left: var(--x);
  translate: -50% -50%;
  rotate: var(--turn);
  width: calc(min(23cqw, 39cqh) * var(--size));
  fill: var(--ink);
}
.print svg:only-of-type {
  width: min(38cqw, 88cqh);
}
@container (aspect-ratio>2.25) {
  .print svg:not(:only-of-type) {
    width: calc(min(17cqw, 58cqh) * var(--size));
    left: var(--column);
    top: var(--row);
  }
}
small {
  font-size: 0.98em;
  margin-bottom: 1.05cqh;
}
dl {
  border-block: 1px solid;
  display: grid;
  grid-template-columns: 25% 41% 34%;
  padding-block: 1.6cqh;
  font-size: 0.96em;
}
dl div {
  display: flex;
  flex-direction: row-reverse;
  justify-content: center;
  align-items: baseline;
  white-space: nowrap;
  gap: 0.3em;
}
dl div + div {
  border-left: 1px solid;
}
dd {
  font-size: min(8.8cqw, 5.5cqh, calc(56cqw / var(--digits)));
}
dl div:last-child dd {
  font-size: min(7.95cqw, 5.5cqh, calc(35cqw / var(--digits)));
}
dl:is(:lang(en), :lang(ja)) div {
  align-items: center;
  flex-direction: column-reverse;
}
dl:is(:lang(en), :lang(ja)) dd {
  font-size: min(8.5cqw, 5cqh, calc(70cqw / var(--digits)));
}
.stamp {
  white-space: nowrap;
  color: #bc3423;
  border: 1.5px solid;
  padding: 0.2em 0.78em;
  margin-top: max(7px, 1.5cqh);
  border-radius: 0.35em;
  transform: rotate(-1.35deg);
  align-self: center;
}
footer {
  margin-block: 1.1cqh;
  font-size: 1.06em;
}
footer b {
  font-size: 1.5em;
}
footer:is(:lang(en), :lang(ja)) {
  font-size: 0.93em;
}
.edge {
  height: 6cqh;
  background: url(./season-print.webp) center 60%/100% 167%;
  mix-blend-mode: multiply;
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 360 40' preserveAspectRatio='none'%3E%3Cpath d='M0 4C62 5 67 35 142 13S223 27 295 9Q339-4 360 6V40H0Z'/%3E%3C/svg%3E");
  mask-size: 100% 100%;
}
@container (height<380px) {
  .poster {
    padding-top: 1.5cqh;
  }
  .ident {
    margin-block: 0.35cqh 0.75cqh;
  }
  .edge {
    height: 4.25cqh;
  }
  h2 {
    font-size: 1.45em;
  }
  dl {
    padding-block: 1.1cqh;
  }
  footer {
    margin-block: 0.9cqh;
  }
}
@container (width<330px) {
  footer:is(:lang(en), :lang(ja)) {
    white-space: normal;
  }
  footer b {
    flex: none;
  }
  .number:lang(ja) {
    font-size: 4.65cqw;
  }
}
@media (prefers-reduced-motion: no-preference) {
  header,
  .ident,
  .number,
  .hand,
  small,
  dl,
  footer,
  .edge {
    animation: lay 0.62s ease-out backwards;
  }
  .ident {
    animation-delay: 0.12s;
  }
  .number {
    animation-delay: 0.24s;
  }
  .hand {
    animation-delay: 0.55s;
  }
  .hand path {
    animation: sign 0.64s 0.88s ease-in-out backwards;
  }
  .print img {
    animation: tide 0.96s 0.35s ease-out backwards;
  }
  .print svg {
    animation: imprint 0.56s calc(0.58s + 78ms * var(--i)) cubic-bezier(0.18, 0.72, 0.23, 1.18) backwards;
  }
  small,
  dl {
    animation-delay: 1.13s;
  }
  footer,
  .edge {
    animation-delay: 1.35s;
  }
  .stamp {
    animation: seal 0.44s 1.88s ease-out backwards;
  }
  @keyframes lay {
    from {
      opacity: 0;
      translate: 0 12px;
    }
  }
  @keyframes sign {
    from {
      stroke-dashoffset: 1;
    }
  }
  @keyframes tide {
    from {
      opacity: 0;
      transform: scaleY(0.28) translateY(22%);
    }
  }
  @keyframes imprint {
    from {
      opacity: 0;
      scale: 0.1;
      translate: -57% 6%;
      fill: #fa4c44;
      rotate: -22deg;
    }
  }
  @keyframes seal {
    from {
      opacity: 0;
      scale: 1.55;
    }
    70% {
      scale: 0.94;
    }
  }
}
</style>
