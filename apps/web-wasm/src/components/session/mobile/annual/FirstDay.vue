<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import dayjs from 'dayjs'
import type { AnnualReport } from '../useAnnualReport'
import Excerpt from './Excerpt.vue'

const { report, sessionId, rightSpeakerId, folding } = defineProps<{
  report: AnnualReport
  sessionId: string
  rightSpeakerId?: string
  folding: boolean
}>()
const { t } = useI18n()
const first = dayjs(report.first)
const date = first.toDate().toLocaleDateString(report.language, { dateStyle: 'long' })
const more = report.firstDayCount - 1
const bubble = useId()

// The trail represents volume, not message length or sender. At high density the
// silhouettes overlap, so limit the layers while keeping the exact count in type.
const layers = Math.min(60, more)
const colors = [
  '#f83719',
  '#fa5222',
  '#ff6521',
  '#ff7814',
  '#ff9519',
  '#ffad41',
  '#ffc378',
  '#fdccd0',
  '#e4beee',
  '#b699fc',
  '#896ff9',
  '#584ee2',
]
const spread = Math.min(1, Math.sqrt(layers / 12))
const trail = Array.from({ length: layers + 1 }, (_, i) => {
  const p = layers ? i / layers : 0
  const wave = Math.sin(p * Math.PI * 2)
  const x = (p - 0.5) * 176 + wave * 139
  const y = (0.5 - p) * 255 + wave * 5
  return {
    fill: i ? colors[Math.round(p * (colors.length - 1))] : `url(#${bubble}-front)`,
    '--pose': `translate(${x * spread}px, ${y * spread}px) rotate(${-10 + wave * 22 + 16 * p}deg) scale(${1.22 - 0.44 * spread * p})`,
    '--delay': i ? `${1000 + p * Math.min(1040, layers * 95)}ms` : '540ms',
  }
}).reverse()
</script>

<template>
  <div class="first-day" :class="{ folding }">
    <h2>
      <time :datetime="report.first">{{ date }}</time>
      <span>{{ t('browser.report.firstLine') }}</span>
    </h2>
    <svg class="day-trail" viewBox="-200 -202 400 404" aria-hidden="true">
      <defs>
        <path :id="bubble" d="M-75 0C-75-39-43-65 0-65S75-39 75 0 43 65 0 65Q-14 65-26 62L-67 70L-57 42Q-75 26-75 0Z" />
        <linearGradient :id="bubble + '-front'" x1="0%" y1="100%" x2="70%" y2="0%">
          <stop offset="0" stop-color="#ff2a16" />
          <stop offset="1" stop-color="#ff6221" />
        </linearGradient>
      </defs>
      <circle class="day-dot" r="64" fill="#fffaf1" />
      <g v-for="(style, i) in trail" :key="i" :style="style">
        <g>
          <use :href="'#' + bubble" stroke="#fffaf1" />
          <template v-if="i === layers">
            <ellipse v-for="x in [-19, 19]" :key="x" :cx="x" rx="9" ry="14" fill="#fffaf1" />
          </template>
        </g>
      </g>
    </svg>
    <i18n-t v-if="more" class="more" keypath="browser.report.firstDay" tag="p" scope="global">
      <template #more>
        <strong>{{ more.toLocaleString(report.language) }}</strong>
      </template>
    </i18n-t>
    <div class="caption">
      <Excerpt
        :session-id="sessionId"
        :right-speaker-id="rightSpeakerId"
        :range="{ startTs: first.unix(), endTs: first.endOf('day').unix() }"
      />
    </div>
  </div>
</template>

<style scoped>
.first-day {
  position: absolute;
  inset: max(var(--top), 13%) 0 max(var(--bottom), 11%);
  margin-inline: auto;
  width: min(100%, max(310px, 110 * var(--u)));
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 3cqh;
  padding-bottom: calc(42px + 0.4em);
  font-size: clamp(18px, 6.45 * var(--u), 32px);
  line-height: 1.36;
  letter-spacing: -0.035em;
  font-weight: 700;
}
h2,
.more {
  margin-inline: 7%;
}
h2 {
  text-align: left;
  font: inherit;
}
time,
h2 span {
  display: block;
}
time {
  color: #ea391a;
  font-size: 1.32em;
  letter-spacing: -0.02em;
  margin-bottom: 0.12em;
}
.day-trail {
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
.day-trail > g {
  transform: var(--pose);
}
.day-dot {
  opacity: 0;
}
.more {
  text-align: right;
  text-wrap: balance;
}
strong {
  font:
    850 1.76em/1 system-ui,
    sans-serif;
  color: #ea391a;
  letter-spacing: -0.06em;
  margin-inline: 0.04em;
}
.caption {
  position: absolute;
  bottom: 0;
  right: 7%;
  width: 86%;
  max-height: 68%;
  overflow: auto;
  scrollbar-width: none;
}
.caption :deep(button) {
  margin: 0 0 0 auto;
  padding-inline: 0;
  font-weight: 500;
}
.caption :deep(button),
.caption :deep(.excerpts) {
  font-size: clamp(14px, 3.8 * var(--u), 17px);
  letter-spacing: normal;
}
.caption:has([aria-expanded='true']) {
  padding: 0.55em 1em 0.4em;
  border-radius: 0.7em;
  background: #fffdf8;
  box-shadow: 0 8px 36px #622f1517;
}
.first-day:has([aria-expanded='true']) .more {
  visibility: hidden;
}
.first-day:not(.folding):has([aria-expanded='true']) .day-trail > g {
  scale: var(--preview-scale, 0.66);
  translate: 0 var(--preview-shift, -16%);
}
@container (height < 650px) {
  .first-day {
    --preview-scale: 0.5;
    --preview-shift: -23%;
    top: var(--top);
    bottom: var(--bottom);
  }
}
@container (height < 540px) and (width >= 520px) {
  .first-day {
    width: min(91%, 175cqh);
    padding: 0;
    grid-template-columns: 52% 48%;
    grid-template-rows: 1fr auto 1fr;
    gap: 2cqh 0;
  }
  h2 {
    align-self: end;
  }
  .more {
    text-align: left;
  }
  .day-trail {
    grid-area: 1 / 2 / 4 / 3;
  }
  .caption {
    position: static;
    margin-inline: 7%;
    max-height: 100%;
    align-self: start;
  }
  .caption :deep(button) {
    margin-left: 0;
  }
  .caption:has([aria-expanded='true']) {
    position: absolute;
    inset: auto 0 0 auto;
    width: 48%;
    margin: 0;
  }
  .first-day:has([aria-expanded='true']) .more {
    visibility: visible;
  }
  .first-day:not(.folding):has([aria-expanded='true']) .day-trail {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  time,
  h2 span,
  .more,
  .caption {
    animation: read-in 660ms ease-out backwards;
  }
  time {
    animation-delay: 470ms;
  }
  h2 span {
    animation-delay: 650ms;
  }
  .more {
    animation-delay: 1410ms;
  }
  .caption {
    animation-delay: 1580ms;
  }
  .day-trail > g {
    transition:
      scale 420ms,
      translate 420ms,
      transform 520ms cubic-bezier(0.65, 0, 0.25, 1),
      opacity 200ms 360ms;
  }
  .day-trail > g > g {
    animation: message-in 560ms var(--delay) cubic-bezier(0.2, 0.75, 0.2, 1) backwards;
  }
  .day-trail > g:last-child > g {
    animation-name: first-in;
  }
  @keyframes read-in {
    from {
      opacity: 0;
      translate: 0 8px;
    }
  }
  @keyframes first-in {
    from {
      opacity: 0;
      transform: translateX(-130px) rotate(-12deg) scale(0.65);
    }
  }
  @keyframes message-in {
    from {
      opacity: 0;
      transform: scale(0.5);
    }
  }
  .folding h2,
  .folding .more,
  .folding .caption {
    opacity: 0;
    transition: opacity 280ms;
  }
  .folding .day-trail > g {
    transform: none;
    opacity: 0;
  }
  .folding .day-dot {
    transition: opacity 120ms 330ms;
    opacity: 1;
  }
}
</style>
