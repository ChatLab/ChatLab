<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useHourDrag } from './useStoryMotion'
import type { AnnualReport } from '../useAnnualReport'

const { report } = defineProps<{ report: AnnualReport }>()
const { t } = useI18n()
const fmt = (n: number) => n.toLocaleString(report.language)
const hour = (i: number) => String(i % 24).padStart(2, '0') + ':00'
const labels = ['browser.report.exchangeStats.year', 'browser.report.exchangeStats.monFri', 'browser.report.weekends']
const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const groups = [{ hours: report.hours, peak: report.peakHour, total: report.total }, ...(report.comparedHours ?? [])]
const scope = ref(0)
const selected = ref(-1)
const clock = computed(() => groups[scope.value])
const slot = computed(() => clock.value.hours[selected.value] ?? clock.value.peak)
const title = computed(() => {
  const n = slot.value.messageCount
  if (!n) return 'browser.report.exchangeStats.blank'
  if (n !== clock.value.peak.messageCount) return 'browser.report.hourly'
  return clock.value.hours.filter((h) => h.messageCount === n).length > 1
    ? 'browser.report.exchangeStats.joint'
    : 'browser.report.exchangeStats.most'
})
const rate = computed(() => {
  const percent = (slot.value.messageCount * 100) / clock.value.total
  return percent > 0 && percent < 1 ? '<1%' : Math.round(percent) + '%'
})

// Keep the center of every column on the observed count. Only the edges interpolate.
const waves = computed(() => {
  const { hours, peak } = clock.value
  return hours.map(({ hour, messageCount: n }, i) => {
    const level = n / peak.messageCount
    const y = Math.max(n ? 0.5 : 0, level * 200)
    const edge = (j: number) =>
      hours[j]?.messageCount ? ((n + hours[j].messageCount) * 100) / peak.messageCount : y * 0.935
    const left = edge(i - 1),
      right = edge(i + 1)
    function curve(k: number) {
      const l = -left * k,
        r = -right * k,
        c = -y * k
      return `M0 ${l} C3 ${l} 4 ${c} 10 ${c} S17 ${r} 20 ${r}`
    }
    const count = Math.max(1, Math.round(54 * level))
    const lines = Array.from({ length: count }, (_, j) => curve((j + 0.41 * Math.sin(j * 0.46)) / count)).join('')
    return { hour, n, level, shape: curve(1) + ' V0 H0Z', shade: curve(0.68) + ' V0 H0Z', lines }
  })
})
function changeScope(i: number) {
  scope.value = i
  selected.value = groups[i].peak.hour
}
const { start, follow, end } = useHourDrag(selected)
function step(e: KeyboardEvent, i: number) {
  selected.value = (i + 24) % 24
  const row = (e.currentTarget as HTMLElement).parentElement
  row?.querySelectorAll('button')[selected.value].focus({ preventScroll: true })
}
</script>
<template>
  <div class="hours" :class="{ foreign: !report.language.startsWith('zh') }">
    <header>
      <div class="label">{{ t('browser.report.exchangeStats.day') }}</div>
      <svg viewBox="0 0 360 160" preserveAspectRatio="none" aria-hidden="true" class="time">
        <text x="180" y="151" font-size="201" text-anchor="middle" textLength="360" lengthAdjust="spacingAndGlyphs">
          {{ hour(slot.hour) }}
        </text>
      </svg>
      <div aria-live="polite">
        <h2>{{ t(title) }}</h2>
        <p>
          {{
            t(
              'browser.report.exchangeStats.timeSlice',
              { start: hour(slot.hour), end: hour(slot.hour + 1), count: fmt(slot.messageCount), rate },
              slot.messageCount
            )
          }}
        </p>
      </div>
    </header>
    <div class="landscape">
      <span>{{ t('browser.report.exchangeStats.explore') }}</span>
      <div
        class="dial"
        :class="{ rising: selected < 0 }"
        @pointerdown="start"
        @pointermove="follow"
        @pointerup="end"
        @pointercancel="end"
        @pointerleave="end"
      >
        <button
          v-for="h in waves"
          :key="h.hour"
          type="button"
          :aria-pressed="slot.hour === h.hour"
          :aria-label="hour(h.hour) + ' · ' + t('browser.sessions.messages', { count: fmt(h.n) }, h.n)"
          :style="{ '--height': h.level * 100 + '%', '--i': h.hour }"
          @click="selected = h.hour"
          @keydown.left.prevent.stop="step($event, h.hour - 1)"
          @keydown.right.prevent.stop="step($event, h.hour + 1)"
        >
          <svg v-if="h.n" viewBox="0 -200 20 200" preserveAspectRatio="none" aria-hidden="true">
            <path :d="h.shape" fill="currentColor" />
            <path v-if="slot.hour !== h.hour" :d="h.shade" fill="#071d90" opacity=".39" />
            <path :d="h.lines" stroke="#fffcf2" stroke-width=".85" vector-effect="non-scaling-stroke" fill="none" />
          </svg>
          <i
            v-if="h.hour === slot.hour || h.n === clock.peak.messageCount || (h.hour % 4 === 0 && h.n)"
            aria-hidden="true"
            :class="{ peak: h.n === clock.peak.messageCount }"
          />
          <small :class="{ mark: h.hour % 4 === 0 || h.hour === slot.hour || h.hour === clock.peak.hour }">
            {{ hour(h.hour).slice(0, 2) }}
          </small>
        </button>
      </div>
    </div>
    <footer>
      <div v-if="report.comparedHours" class="scopes">
        <button v-for="(group, i) in groups" :key="i" type="button" :aria-pressed="scope === i" @click="changeScope(i)">
          {{ t(labels[i]) }}
          <svg viewBox="0 0 100 46" preserveAspectRatio="none">
            <text x="50" y="42" text-anchor="middle" font-size="55" textLength="98" lengthAdjust="spacingAndGlyphs">
              {{ hour(group.peak.hour) }}
            </text>
          </svg>
        </button>
      </div>
      <small v-if="report.peakWeekday">
        {{
          t(
            'browser.report.exchangeStats.weekday',
            {
              day: t('common.weekday.' + weekdays[report.peakWeekday.weekday - 1]),
              count: fmt(report.peakWeekday.messageCount),
            },
            report.peakWeekday.messageCount
          )
        }}
      </small>
    </footer>
  </div>
</template>
<style scoped>
.hours {
  width: var(--measure);
  height: 100%;
  display: grid;
  grid-template-rows: 47% 1fr auto;
  gap: min(2.1cqh, 19px);
  font-weight: 800;
  line-height: 1.2;
  text-align: left;
  --red: #d91804;
}
header {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: min(1.1cqh, 10px);
  align-content: stretch;
}
.label {
  font-size: clamp(15px, 6 * var(--u), 29px);
  letter-spacing: -0.04em;
}
.time {
  display: block;
  width: 110%;
  margin-inline: -5%;
  height: 100%;
  color: var(--red);
}
text {
  font-family: system-ui, sans-serif;
  font-weight: 1000;
  letter-spacing: 0.017em;
  stroke: currentColor;
  stroke-width: 0.017em;
  fill: currentColor;
}
h2 {
  font-size: clamp(19px, 8.4 * var(--u), 41px);
  letter-spacing: -0.055em;
  line-height: 1.14;
  text-wrap: balance;
}
header p {
  margin-top: 4px;
  font-size: clamp(14px, 4.48 * var(--u), 20px);
  letter-spacing: -0.022em;
}
.foreign h2 {
  font-size: clamp(19px, 7.2 * var(--u), 34px);
}
.landscape {
  display: flex;
  flex-direction: column;
  gap: 1.8cqh;
  min-height: 0;
  color: var(--muted);
  font-size: var(--note);
  font-weight: 600;
}
.dial {
  display: flex;
  flex: 1;
  min-height: 0;
  margin: 0 -5% 23px;
  touch-action: pan-y;
  user-select: none;
  border-bottom: 1px solid #130e1766;
}
button {
  cursor: pointer;
  border: 0;
  padding: 0;
  background: none;
  color: inherit;
}
.dial button {
  flex: 1;
  position: relative;
  color: #153de2;
}
.dial button:nth-child(n + 6) {
  color: #0748fa;
}
.dial button:nth-child(n + 14) {
  color: #1031ce;
}
.dial button[aria-pressed='true'] {
  color: #fc2409;
}
.dial svg {
  position: absolute;
  inset: 0;
  width: 96%;
  height: 100%;
  transform-origin: 50% 100%;
  overflow: visible;
}
i {
  position: absolute;
  left: 50%;
  bottom: var(--height);
  width: 7px;
  height: 7px;
  transform: translate(-50%, 50%);
  background: #fffaee;
  border: 1.5px solid;
  border-radius: 50%;
  box-shadow: 0 0 0 1px #fff8;
}
.peak {
  background: currentColor;
  box-shadow: 0 0 0 2px #fff;
}
[aria-pressed='true'] i {
  z-index: 1;
  width: 10px;
  background: currentColor;
  box-shadow:
    0 0 0 2px #fff,
    0 0 0 4px #f41a1233;
  height: 10px;
}
.dial small {
  white-space: nowrap;
  left: 50%;
  transform: translateX(-50%);
  min-width: max-content;
  display: block;
  position: absolute;
  top: calc(100% + 6px);
  width: 100%;
  text-align: center;
  color: #3b2a29;
  font:
    600 clamp(8px, 2.5 * var(--u), 12px)/14px system-ui,
    sans-serif;
  letter-spacing: -0.04em;
}
.dial .mark {
  color: #111;
  font-weight: 900;
  font-size: clamp(10px, 3.1 * var(--u), 15px);
}
.dial [aria-pressed='true'] small {
  color: #bd1403;
  font-weight: 900;
}
.scopes {
  display: flex;
  justify-content: space-between;
  font-size: var(--note);
  letter-spacing: -0.04em;
}
.scopes button {
  width: 29%;
  text-align: left;
  font-weight: 800;
  white-space: nowrap;
}
.scopes svg {
  height: min(6.2cqh, 63px);
  width: 100%;
  display: block;
  margin: 2px 0 0 -2%;
  border-bottom: 3px solid transparent;
}
.scopes [aria-pressed='true'] svg {
  color: #bf1507;
  border-color: currentColor;
}
footer small {
  display: block;
  margin-top: 1cqh;
  color: var(--muted);
  font-size: clamp(12px, 3.45 * var(--u), 16px);
  font-weight: 550;
}
footer:empty {
  display: none;
}
@container (height<650px) {
  .hours {
    gap: 9px;
    grid-template-rows: 45% 1fr auto;
  }
  .dial small:not(.mark) {
    font-size: 8px;
  }
  .landscape {
    gap: 8px;
    font-size: 12px;
  }
  footer small {
    margin-top: 4px;
  }
}
@container (width>=520px) and (height <590px) {
  .hours {
    width: 100%;
    grid-template-columns: 44% 1fr;
    grid-template-rows: 1fr auto;
    column-gap: 6%;
    row-gap: 8px;
  }
  header {
    grid-row: span 2;
  }
  .time {
    width: 100%;
    margin: 0;
  }
  .dial {
    margin-inline: 0;
  }
  .dial small:not(.mark) {
    font-size: 0;
  }
  .dial small.mark {
    font-size: 9px;
  }
  .scopes svg {
    height: max(23px, 6cqh);
  }
  header p,
  .scopes {
    font-size: 12px;
  }
}
@container (width < 365px) {
  .dial small:not(.mark) {
    font-size: 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .time {
    animation: press 0.64s 0.29s both cubic-bezier(0.18, 0.76, 0.28, 1);
    transform-origin: left bottom;
  }
  .dial.rising svg {
    animation: crest 0.73s calc(0.52s + var(--i) * 0.022s) both cubic-bezier(0.24, 0.78, 0.21, 1);
  }
  .dial.rising small {
    animation: appear 0.28s 0.73s backwards;
  }
  .dial.rising i {
    animation: appear 0.4s calc(0.96s + var(--i) * 0.022s) both;
  }
  .scopes,
  footer small {
    animation: appear 0.48s 1.18s both;
  }
  @keyframes press {
    from {
      opacity: 0;
      transform: translateY(4%) scaleY(0.67);
      clip-path: inset(0 100% 0 0);
    }
    to {
      opacity: 1;
      transform: none;
      clip-path: inset(0);
    }
  }
  @keyframes crest {
    from {
      transform: scaleY(0);
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
}
</style>
