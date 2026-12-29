<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { pair, language } = report
const { t } = useI18n()
const format = (n: number) => n.toLocaleString(language)
const longest = Math.max(...pair.map((p) => p.average))
const step = 10 ** Math.floor(Math.log10(longest))
const lap = Math.ceil(longest / 0.9 / step) * step
const rings = pair.map((person, i) => ({
  ...person,
  radius: i ? 100 : 134,
  ink: i ? '#ffb480' : '#a7b7ff',
  glow: i ? '#ff864b' : '#5a73ff',
  style: { '--part': person.average / lap, '--span': (person.average / longest) * 1.24 + 's' },
}))
const digits = Math.max(...pair.map((p) => format(p.average).length))
</script>
<template>
  <div class="exchange" :class="{ foreign: !language.startsWith('zh') }">
    <header>
      <div class="label">{{ t('browser.report.exchangeStats.between') }}</div>
      <h2>{{ t('browser.report.exchangeStats.oneByOne') }}</h2>
      <p>{{ t('browser.report.exchangeStats.interval') }}</p>
    </header>
    <div class="dial">
      <svg viewBox="-176 -176 352 352" aria-hidden="true" fill="none">
        <defs>
          <linearGradient id="afterglow" x1="0" y1="0" x2="1" y2="0">
            <stop stop-color="#92a6ff" stop-opacity="0" />
            <stop offset=".18" stop-color="#a1b4ff" stop-opacity=".48" />
            <stop offset=".55" stop-color="#7181ff" stop-opacity=".11" />
            <stop offset=".84" stop-color="#ffd6d3" stop-opacity=".55" />
            <stop offset="1" stop-color="#8686ee" stop-opacity="0" />
          </linearGradient>
          <template v-for="(ring, i) in rings" :key="ring.memberId">
            <radialGradient :id="'halo' + i" gradientUnits="userSpaceOnUse" cx="0" cy="0" :r="ring.radius + 32">
              <stop
                v-for="s in [0, 0.6, 0.94, 1, 1.06, 1.4, 2]"
                :key="s"
                :offset="(ring.radius + 32 * (s - 1)) / (ring.radius + 32)"
                :stop-color="ring.glow"
                :stop-opacity="(1 - Math.abs(1 - s)) ** 2"
              />
            </radialGradient>
            <radialGradient :id="'tines' + i" gradientUnits="userSpaceOnUse" cx="0" cy="0" :r="ring.radius + 27">
              <stop :offset="(ring.radius - 9) / (ring.radius + 27)" :stop-color="ring.glow" stop-opacity="0" />
              <stop :offset="ring.radius / (ring.radius + 27)" stop-color="#fff" />
              <stop offset=".96" :stop-color="ring.ink" stop-opacity=".8" />
              <stop offset="1" :stop-color="ring.glow" stop-opacity="0" />
            </radialGradient>
            <mask :id="'elapsed' + i" x="-176" y="-176" width="352" height="352" maskUnits="userSpaceOnUse">
              <circle
                :r="ring.radius"
                transform="rotate(-90)"
                class="sweep"
                :style="ring.style"
                pathLength="1"
                stroke="white"
                stroke-width="66"
              />
            </mask>
          </template>
        </defs>
        <g class="veil" stroke="url(#afterglow)">
          <path
            v-for="i in 28"
            :key="i"
            :opacity="0.24 / i ** 0.48"
            :d="`M -194 ${16 - i * 0.9} Q-165 ${-103 + i * 0.92} -86 -135 T 66 -173`"
          />
          <path
            v-for="i in 42"
            :key="'v' + i"
            :opacity="0.38 / i ** 0.6"
            :d="`M -192 ${-49 + i} C -65 ${-12 + i * 0.58} -65 -20 16 46 S ${107 + i * 0.66} ${169 - i} 184 74`"
          />
        </g>
        <circle
          v-for="i in 12"
          :key="i"
          :r="64 + i * 5.7"
          stroke="#858fff"
          stroke-width=".42"
          :opacity="0.02 + 0.015 * i"
        />
        <g v-for="(ring, i) in rings" :key="ring.memberId">
          <circle
            :r="ring.radius + 10"
            stroke-width="25"
            stroke="#8d98e0"
            opacity=".24"
            pathLength="180"
            stroke-dasharray=".09 .91"
          />
          <g :mask="'url(#elapsed' + i + ')'">
            <circle :r="ring.radius" stroke-width="64" :stroke="'url(#halo' + i + ')'" opacity=".84" />
            <circle
              :r="ring.radius + 9"
              stroke-width="36"
              :stroke="'url(#tines' + i + ')'"
              pathLength="180"
              stroke-dasharray=".19 .81"
            />
            <circle :r="ring.radius" :stroke="ring.ink" stroke-width="6" opacity=".32" />
            <circle :r="ring.radius" stroke="#fff9ee" stroke-width="1.25" />
          </g>
          <g class="tip" :style="{ ...ring.style, color: ring.ink }">
            <path :d="`M0 -${ring.radius - 6}v-29`" stroke="currentColor" />
            <circle :cy="-ring.radius" r="2.15" fill="#fff" />
          </g>
        </g>
        <path class="comma" fill="#d4d7ff" d="M-8 12Q1 6 1-3A9 9 0 1 1 10-13Q11 3-7 13Z" />
      </svg>
      <small>{{ t('browser.report.exchangeStats.lap', { n: format(lap) }) }}</small>
    </div>
    <div class="figures" :style="{ '--size': Math.min(17.8, 49 / (digits + 0.65)) }">
      <div v-for="ring in rings" :key="ring.memberId" class="gap" :style="{ ...ring.style, color: ring.ink }">
        <b class="truncate" :title="ring.name">{{ ring.name }}</b>
        <div class="elapsed">
          <i18n-t keypath="browser.report.exchangeStats.seconds" scope="global" :plural="ring.average">
            <template #count>
              <strong>{{ format(ring.average) }}</strong>
            </template>
          </i18n-t>
        </div>
        <p>{{ t('browser.report.exchangeStats.samples', { count: format(ring.samples) }, ring.samples) }}</p>
      </div>
    </div>
    <p class="note">{{ t('browser.report.exchangeStats.intervalNote') }}</p>
  </div>
</template>
<style scoped>
.exchange {
  width: var(--measure);
  height: 100%;
  min-width: 0;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto auto;
  padding: 3cqh 0 2cqh;
  text-align: left;
  font-size: var(--note);
  line-height: 1.4;
}
header {
  color: #efedff;
}
.label {
  width: fit-content;
  font: 600 1.05em/1.05 var(--serif);
  padding-left: 0.55em;
  color: #b5c1ff;
  border-left: 2px solid currentColor;
  letter-spacing: 0.08em;
}
h2 {
  margin: 0.35em 0 0.12em;
  font: 700 calc(10.5 * var(--u))/1.25 var(--serif);
  letter-spacing: 0.01em;
  color: #fff;
}
header p {
  font-size: 1.12em;
}
.foreign h2 {
  font-size: calc(8.2 * var(--u));
  letter-spacing: -0.03em;
}
.dial {
  position: relative;
  height: 100%;
  display: grid;
  place-items: center;
  min-width: 0;
}
svg {
  position: absolute;
  width: 108%;
  height: 100%;
  overflow: visible;
}
small {
  color: #d2d7ff;
  font-size: max(12px, 0.83em);
  position: absolute;
  top: 57%;
  font-variant-numeric: tabular-nums;
}
.veil {
  filter: blur(0.9px);
}
.sweep {
  stroke-dasharray: 1;
  stroke-dashoffset: calc(1 - var(--part));
}
.tip {
  transform: rotate(calc(var(--part) * 1turn));
  filter: drop-shadow(0 0 3px currentColor);
}
.comma {
  filter: drop-shadow(0 0 6px #a6a4ff) drop-shadow(0 0 13px #5a68ff);
}
.figures {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8%;
}
.gap b {
  display: block;
  font: 700 1.6em/1.25 var(--serif);
}
.elapsed {
  font: 600 1.55em/1.2 var(--serif);
  white-space: nowrap;
  margin-block: 0.1em;
}
strong {
  font:
    600 calc(var(--size) * var(--u))/0.95 'Iowan Old Style',
    'Times New Roman',
    serif;
  letter-spacing: -0.06em;
}
.gap p {
  font-size: 1.16em;
  font-weight: 550;
}
.note {
  font-size: max(12px, 0.92em);
  color: #c5c6df;
  text-wrap: pretty;
  margin-top: 2.7cqh;
}
.foreign .elapsed {
  font-size: 1.22em;
}
@container (height < 685px) {
  .exchange {
    padding: 1cqh 0 0;
  }
  .gap b {
    font-size: 1.35em;
  }
  .note {
    margin-top: 1.6cqh;
  }
}
@container (width >= 520px) and (height < 580px) {
  .exchange {
    width: 100%;
    grid-template-columns: 46% 51%;
    grid-template-rows: auto auto auto;
    align-content: center;
    gap: 2cqh 3%;
    padding: 0;
  }
  .dial {
    grid-area: 1/1/4/2;
    max-height: 65cqh;
    align-self: center;
  }
  .note {
    margin: 0;
  }
  .label {
    display: none;
  }
  h2 {
    margin: 0;
    font-size: var(--headline);
  }
  .foreign h2 {
    font-size: var(--headline);
  }
  .gap b,
  .gap p,
  header p {
    font-size: 1em;
  }
  .elapsed {
    font-size: 1.1em;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .comma {
    animation: punctuate 0.7s 0.32s cubic-bezier(0.15, 0.7, 0.2, 1) backwards;
  }
  .sweep {
    animation: sweep var(--span) 0.68s linear backwards;
  }
  .tip {
    animation: progress var(--span) 0.68s linear backwards;
  }
  .veil {
    animation: glide 8s ease-in-out alternate infinite;
  }
  .gap {
    animation: lit 0.54s calc(0.45s + var(--span)) ease-out backwards;
  }
  .note {
    animation: lit 0.6s 1.67s ease-out backwards;
  }
  @keyframes sweep {
    from {
      stroke-dashoffset: 1;
    }
  }
  @keyframes progress {
    from {
      transform: rotate(0turn);
    }
  }
  @keyframes punctuate {
    from {
      opacity: 0;
      transform: translateY(-20px) scale(1.85);
    }
  }
  @keyframes glide {
    to {
      transform: rotate(-13deg);
    }
  }
  @keyframes lit {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
}
</style>
