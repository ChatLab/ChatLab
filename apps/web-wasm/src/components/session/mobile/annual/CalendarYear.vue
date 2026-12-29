<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { calendarTimeline } from './calendar'
import { volumes } from './calendarLights'

const { layer, language } = defineProps<{
  layer: ReturnType<typeof calendarTimeline>['layers'][number]
  language: string
}>()
const { t } = useI18n()
const selected = ref<number>()
const grid = ref<HTMLElement>()
const dateFormat = new Intl.DateTimeFormat(language, { dateStyle: 'long' })
const monthFormat = new Intl.DateTimeFormat(language, { month: 'short' })
const messages = (n: number) => t('browser.sessions.messages', { count: n.toLocaleString(language) }, n)
const { year, counts } = layer
const months = Array.from({ length: 12 }, (_, m) => ({
  label: monthFormat.format(new Date(year, m, 1)),
  days: counts.slice(m * 31, m * 31 + 31).map((count, d) => ({
    slot: m * 31 + d,
    label: count ? dateFormat.format(new Date(year, m, d + 1)) + ' · ' + messages(count) : '',
  })),
}))
const activeDays = counts.filter(Boolean).length
const total = counts.reduce((a, b) => a + b, 0)
const current = computed(() => selected.value ?? counts.findIndex(Boolean))
const date = computed(() =>
  selected.value === undefined
    ? t('browser.report.days', { days: activeDays }, activeDays)
    : dateFormat.format(new Date(year, Math.floor(selected.value / 31), (selected.value % 31) + 1))
)

async function move(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  const step = event.key === 'ArrowLeft' ? -1 : 1
  for (let i = current.value + step; i >= 0 && i < counts.length; i += step) {
    if (!counts[i]) continue
    selected.value = i
    await nextTick()
    grid.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    break
  }
}
</script>

<template>
  <!-- Dates stay on the scene canvas. Only the labels and input targets live here. -->
  <div class="detail">
    <div ref="grid" class="months" @click.stop @keydown="move">
      <div v-for="month in months" :key="month.label" class="month">
        <span>{{ month.label }}</span>
        <div class="days">
          <template v-for="day in month.days" :key="day.slot">
            <button
              v-if="day.label"
              type="button"
              :tabindex="day.slot === current ? 0 : -1"
              :aria-pressed="day.slot === selected"
              :aria-label="day.label"
              @click="selected = day.slot === selected ? undefined : day.slot"
            />
            <span v-else />
          </template>
        </div>
      </div>
    </div>
    <div class="key">
      {{ t('browser.report.history.volume') }}
      <span v-for="(n, i) in volumes" :key="n">
        <i :style="{ '--level': i + 1 }" />
        {{ n }}+
      </span>
    </div>
    <output>
      <span>{{ date }}</span>
      <strong>{{ messages(selected === undefined ? total : counts[selected]) }}</strong>
    </output>
  </div>
</template>

<style scoped>
.detail {
  position: absolute;
  inset: 0;
  opacity: var(--detail);
  color: #edfffa;
  font:
    500 clamp(11px, 2.95 * var(--u), 16px)/1.2 system-ui,
    sans-serif;
  text-shadow: 0 1px 5px #001e20;
}
.months {
  position: absolute;
  left: var(--grid-x);
  top: var(--grid-y);
  width: var(--grid-w);
  height: var(--grid-h);
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0 5%;
  grid-template-rows: repeat(4, 1fr);
  pointer-events: auto;
}
.month {
  display: grid;
  grid-template-rows: 30% 70%;
}
.month > span {
  align-self: center;
  padding-left: 0.2em;
  letter-spacing: 0.08em;
  color: #d3f7f3;
}
.days {
  display: grid;
  grid-template: repeat(4, 1fr) / repeat(8, 1fr);
}
.days button {
  display: grid;
  place-items: center;
  min-width: 0;
  cursor: pointer;
  position: relative;
}
.days button[aria-pressed='true']::after,
.days button:hover::after {
  content: '';
  position: absolute;
  width: min(3.5cqw, 2.1cqh, 22px);
  aspect-ratio: 1;
  border-radius: 50%;
  border: 1px solid #ebfffb;
}
.key,
.key span {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.3em;
}
.key {
  position: absolute;
  inset-inline: 0;
  top: calc(var(--grid-y) + var(--grid-h) + 1.35cqh);
  gap: 1.25em;
  font-size: 0.95em;
  color: #c7e6e3;
}
i {
  display: block;
  width: min(2cqw, 1.6cqh, 12px);
  aspect-ratio: 1;
  background: #adfff2;
  opacity: calc(0.1 + 0.22 * var(--level));
  transform: scale(calc(0.47 + 0.13 * var(--level)));
}
output {
  position: absolute;
  right: var(--pad);
  top: calc(50% + var(--grid-h) / 2 + 11cqh);
  width: 48%;
  display: grid;
  gap: 0.45em;
  text-align: right;
  font-size: clamp(13px, 3.65 * var(--u), 19px);
}
strong {
  font-size: 1.24em;
  color: #fffef4;
}
@container (height < 680px) {
  output {
    font-size: 12px;
    gap: 0.2em;
  }
}
@container (width >= 520px) and (height < 540px) {
  .detail {
    font-size: 10px;
  }
  .key {
    top: calc(var(--grid-y) + var(--grid-h) + 2px);
    gap: 0.8em;
  }
  output {
    width: calc(var(--grid-x) - 2.5cqw);
    right: 1.5cqw;
    top: calc(53% + 24px);
    font-size: clamp(10px, 2.2cqw, 14px);
  }
}
</style>
