<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePreferredReducedMotion } from '@vueuse/core'
import type { AnnualReport } from '../useAnnualReport'
import { calendarTimeline } from './calendar'
import { drawMist, ease } from './calendarLights'
import { rise as riseCamera } from './calendarRise'
import { calendarBounds, createUnfold } from './calendarUnfold'
import CalendarYear from './CalendarYear.vue'

const { history, year, language, rise } = defineProps<{
  history: NonNullable<AnnualReport['history']>
  year: number
  language: string
  rise: boolean
}>()
const { t } = useI18n()
const motion = usePreferredReducedMotion()
const canvas = ref<HTMLCanvasElement>()
const mist = ref<HTMLCanvasElement>()
const closeButton = ref<HTMLButtonElement>()
const calendar = calendarTimeline(history.dates, history.calendarDays)
const { layers, target, latest, count, added, leap } = calendar
const numerals = language === 'zh-TW' ? '零一兩三四五六七八九十' : '零一两三四五六七八九十'
const years = language.startsWith('zh') ? (numerals[layers.length] ?? layers.length) : layers.length
const firstLit = layers[target].year
const dateLabel = new Date(latest + 'T00:00:00').toLocaleDateString(language, { dateStyle: 'long' })
const expanded = ref<number>()
const activeYear = computed(() => (expanded.value === undefined ? undefined : layers[expanded.value].year))
const playing = ref(motion.value !== 'reduce')
const pose = shallowRef<ReturnType<ReturnType<typeof createUnfold>>>()
const grid = shallowRef<Record<string, string>>({})
const thisYear = year === new Date().getFullYear()
// One stroke per digit keeps the date thin and tall even without a display font.
const digits = [
  'M19 1Q1 1 1 24V128Q1 151 19 151T37 128V24Q37 1 19 1Z',
  'M5 12L19 1V151',
  'M1 36V15Q1 1 19 1T37 15V38C37 62 2 130 1 151H38',
  'M1 24Q1 1 19 1T37 22V52Q37 73 17 73Q37 73 37 96V128Q37 151 19 151T1 127',
  'M29 151V1H27L0 107H39',
  'M37 1H2V65Q8 57 19 57Q37 57 37 73V135Q37 151 19 151T1 135V121',
  'M36 23Q36 1 19 1Q1 1 1 32V130Q1 151 19 151T37 129V83Q37 60 19 60T1 83',
  'M0 1H38L6 151',
  'M19 73Q2 73 2 52V22Q2 1 19 1T36 22V52Q36 73 19 73Q1 73 1 95V129Q1 151 19 151T37 129V95Q37 73 19 73',
  'M2 129Q2 151 19 151Q37 151 37 120V22Q37 1 19 1T1 23V69Q1 92 19 92T37 69',
]
const strokes = computed(() =>
  (activeYear.value?.toString() ?? latest.slice(5).replace('-', '')).split('').map((n) => digits[Number(n)])
)
let draw: ReturnType<typeof createUnfold> | undefined
let observer: ResizeObserver | undefined
let frame = 0
let started = 0
let width = 0,
  height = 0
let origin: number | undefined
function restoreFocus() {
  const el = canvas.value?.parentElement
  if (el && el.closest('section') === document.activeElement && origin !== undefined) {
    el.querySelector<HTMLButtonElement>('[data-year="' + layers[origin].year + '"]')?.focus({ preventScroll: true })
  }
  origin = undefined
}
function paint(now: number) {
  if (!draw || !width || !height) return
  const reduced = motion.value === 'reduce'
  pose.value = draw(width, height, reduced ? Infinity : Math.max(0, now - started), expanded.value, reduced)
  if (!pose.value.done) frame = requestAnimationFrame(paint)
  else {
    playing.value = false
    if (expanded.value === undefined && origin !== undefined) nextTick(restoreFocus)
  }
}
function update() {
  cancelAnimationFrame(frame)
  paint(performance.now())
}
function replay() {
  canvas.value?.closest('section')?.focus({ preventScroll: true })
  playing.value = true
  started = performance.now()
  update()
}

function inspect(index: number) {
  if (!layers[index] || index === expanded.value) return
  if (expanded.value === undefined) origin = index
  playing.value = false
  expanded.value = index
  update()
  nextTick(() => closeButton.value?.focus({ preventScroll: true }))
}
function closeYear() {
  if (expanded.value === undefined) return
  canvas.value?.closest('section')?.focus({ preventScroll: true })
  expanded.value = undefined
  update()
}
function tap(event: MouseEvent) {
  const index = pose.value?.hit(event.offsetX, event.offsetY) ?? -1
  if (index >= 0) inspect(index)
  else closeYear()
}
function key(event: KeyboardEvent) {
  if (expanded.value === undefined || event.defaultPrevented) return
  if (event.key === 'Escape') closeYear()
  else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
    inspect(expanded.value + (event.key === 'ArrowLeft' ? -1 : 1))
  else return
  event.preventDefault()
}

onMounted(() => {
  const el = canvas.value!
  const ctx = el.getContext('2d')
  if (!ctx) {
    playing.value = false
    return
  }
  drawMist(mist.value!)
  draw = createUnfold(ctx, calendar, import.meta.env.DEV && rise ? riseCamera : undefined)
  started = performance.now()
  observer = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width
    height = entry.contentRect.height
    const ratio = Math.min(devicePixelRatio, 2.5)
    el.width = Math.round(width * ratio)
    el.height = Math.round(height * ratio)
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    const box = calendarBounds(width, height)
    grid.value = {
      '--grid-x': box.left + 'px',
      '--grid-y': box.top + 'px',
      '--grid-w': box.width + 'px',
      '--grid-h': box.height + 'px',
    }
    update()
  })
  observer.observe(el)
})
watch(motion, () => {
  playing.value = false
  started = performance.now() - 10000
  update()
})
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  observer?.disconnect()
})
</script>
<template>
  <div
    class="calendar"
    :class="{ playing, focused: expanded !== undefined, turning: pose && pose.turn < 1 }"
    :style="grid"
    @keydown="key"
  >
    <canvas ref="mist" class="mist" width="320" height="640" aria-hidden="true" />
    <canvas ref="canvas" aria-hidden="true" @click="tap" />
    <div class="scene">
      <header>
        <div class="range">
          {{ layers[0].year }} — {{ year }}
          <button
            v-if="expanded !== undefined"
            ref="closeButton"
            type="button"
            :aria-label="t('common.close')"
            @click="closeYear"
          >
            <UIcon name="i-heroicons-x-mark" />
          </button>
          <button
            v-else-if="!playing && draw && motion !== 'reduce' && pose?.done"
            type="button"
            :aria-label="t('browser.report.replay')"
            @click="replay"
          >
            <UIcon name="i-heroicons-arrow-path" />
          </button>
        </div>
        <h2>
          <time :datetime="activeYear?.toString() ?? latest" :aria-label="activeYear?.toString() ?? dateLabel">
            <svg viewBox="-2 -2 223 156" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
              <Transition name="digits" :css="motion !== 'reduce'">
                <g :key="activeYear ?? latest">
                  <path
                    v-for="(d, i) in strokes"
                    :key="i"
                    :d="d"
                    :transform="
                      'translate(' +
                      (activeYear ? [0, 59, 119, 180] : [0, 51, 132, 187])[i] +
                      ',0) scale(' +
                      (activeYear ? 0.94 : 0.78) +
                      ' 1)'
                    "
                    pathLength="1"
                    :style="{ '--i': i }"
                  />
                  <rect
                    v-if="!activeYear"
                    x="103"
                    y="142"
                    width="5"
                    height="9"
                    rx="2.5"
                    fill="currentColor"
                    stroke="none"
                  />
                </g>
              </Transition>
            </svg>
          </time>
          <span :aria-hidden="expanded !== undefined">
            {{
              firstLit === year
                ? t('browser.report.history.firstLight')
                : t('browser.report.history.priorLight', { year: firstLit })
            }}
          </span>
        </h2>
      </header>
      <button
        v-for="item in pose?.years"
        :key="item.year"
        type="button"
        class="year"
        :style="item.style"
        :data-year="item.year"
        :disabled="item.style.opacity < 0.2 || item.index === expanded"
        :aria-label="t('browser.report.history.inspectYear', { year: item.year })"
        @click="inspect(item.index)"
      >
        {{ item.year }}
      </button>
      <footer :aria-hidden="expanded !== undefined">
        <p>{{ t('browser.report.history.span', { years }) }}</p>
        <i18n-t v-if="count" keypath="browser.report.history.litTotal" tag="p" scope="global" :plural="count">
          <template #count>
            <strong>{{ count }}</strong>
          </template>
        </i18n-t>
        <p v-else>{{ t('browser.report.history.leapOnly') }}</p>
        <p v-if="count" class="new">
          {{
            !added
              ? t('browser.report.history.unchanged')
              : t(
                  thisYear ? 'browser.report.history.thisYear' : 'browser.report.history.newDates',
                  { count: added, year },
                  added
                )
          }}
        </p>
        <small v-if="leap && count">{{ t('browser.report.history.leap') }}</small>
        <span class="sr-only">{{ t('browser.report.history.rule') }}</span>
      </footer>
      <Transition name="detail" :css="motion !== 'reduce'" @before-leave="(el) => el.setAttribute('inert', '')">
        <CalendarYear
          v-if="expanded !== undefined"
          :key="expanded"
          :layer="layers[expanded]"
          :language="language"
          :style="{ '--detail': ease(((pose?.turn ?? 1) - 0.7) / 0.3) }"
          :inert="(pose?.turn ?? 1) < 0.92"
        />
      </Transition>
    </div>
  </div>
</template>
<style scoped>
.calendar,
.scene,
canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.calendar {
  --pad: max(6.7cqw, 50cqw - 380px);
  text-align: left;
  color: #fffbea;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  isolation: isolate;
}
.mist {
  pointer-events: none;
  transform: scale(1.04);
}
header,
footer {
  position: absolute;
  left: var(--pad);
  right: var(--pad);
  text-shadow: 0 1px 10px #002f33a8;
}
header {
  top: calc(var(--top) + 0.65cqh);
}
.range {
  position: relative;
  font:
    440 clamp(11px, 3 * var(--u), 16px)/1.25 system-ui,
    sans-serif;
  letter-spacing: 0.24em;
}
.scene {
  pointer-events: none;
}
button {
  pointer-events: auto;
  cursor: pointer;
}
button:disabled {
  pointer-events: none;
}
button:focus-visible {
  outline: 1px solid #aefff2;
  outline-offset: 1px;
}
.range button {
  display: grid;
  place-items: center;
  position: absolute;
  top: calc(50% - 22px);
  right: -12px;
  width: 44px;
  height: 44px;
  font-size: 17px;
  opacity: 0.8;
}
h2 {
  font-size: clamp(14px, 3.95 * var(--u), 22px);
  letter-spacing: 0.045em;
  font-weight: 500;
  line-height: 1.42;
  margin-top: 1.3cqh;
  white-space: pre-line;
}
time {
  display: block;
  width: min(38cqw, 18cqh, 222px);
  margin-left: -1.3%;
  margin-bottom: 1.25cqh;
}
time svg {
  width: 100%;
  display: block;
}
.year {
  position: absolute;
  white-space: nowrap;
  color: #fffdf0;
  text-shadow:
    0 1px 5px #001c1f,
    0 1px 12px #002022;
  font-family: system-ui, sans-serif;
  letter-spacing: 0.04em;
  line-height: 1;
  min-width: 36px;
  min-height: 24px;
  transform: translate(-50%, -50%);
  font-size: 11px;
  font-weight: 580;
}

.focused time {
  width: min(37cqw, 15cqh, 202px);
}
.focused h2 span,
.focused footer {
  opacity: 0;
  visibility: hidden;
}
.focused .year {
  font-size: clamp(12px, 3.55 * var(--u), 17px);
  min-height: 38px;
  color: #f5fff9;
}
.year:enabled:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
footer {
  bottom: calc(var(--bottom) + 2.1cqh);
  font-size: clamp(15px, 4.8 * var(--u), 25px);
  letter-spacing: 0.018em;
  line-height: 1.45;
  font-weight: 520;
}
strong {
  font:
    800 1.15em/1 system-ui,
    sans-serif;
}
.new {
  margin-top: 0.36em;
  font-size: 0.82em;
  color: #ffc383;
}
footer small {
  display: block;
  margin-top: 0.3em;
  font-size: 0.73em;
}
@container (height < 680px) {
  time {
    width: 14cqh;
    margin-bottom: 1.1cqh;
  }
  time path {
    stroke-width: 2.25;
  }
  h2 {
    margin-top: 0.75cqh;
    line-height: 1.32;
  }
  footer {
    bottom: var(--bottom);
    line-height: 1.36;
  }
}
@container (width >= 520px) and (height < 540px) {
  .calendar {
    --pad: 5cqw;
  }
  .focused {
    --pad: 3.5cqw;
  }
  header,
  footer {
    right: 56cqw;
  }
  header {
    top: var(--top);
  }
  footer {
    font-size: clamp(12px, 3.55cqh, 17px);
  }
  h2 {
    font-size: clamp(13px, 4cqh, 19px);
  }
  time {
    width: min(27cqh, 54%);
  }
  .focused time {
    width: min(15cqw, 20cqh);
  }
  .range button {
    right: calc(-56cqw + var(--pad));
  }
  .scene {
    background: linear-gradient(90deg, #002023c9, transparent 56%);
  }
}
@container (width >= 520px) and (height < 410px) {
  h2 {
    display: flex;
    align-items: center;
    gap: 2cqw;
    font-size: 13px;
    letter-spacing: 0;
  }
  time {
    width: 14cqw;
    flex: none;
    margin-bottom: 0;
  }
  footer {
    bottom: calc(var(--bottom) - 7px);
  }
}
@media (prefers-reduced-motion: no-preference) {
  .detail-leave-active {
    transition: opacity 0.15s;
  }
  .calendar .detail-leave-to {
    opacity: 0;
  }
  .year {
    transition: font-size 0.5s;
  }
  time {
    transition: width 0.9s cubic-bezier(0.3, 0, 0.2, 1);
  }
  h2 span,
  footer {
    transition:
      opacity 0.36s 0.68s,
      visibility 0s 0.68s;
  }
  .focused h2 span,
  .focused footer {
    transition:
      opacity 0.26s,
      visibility 0s 0.26s;
  }
  .digits-enter-active,
  .digits-leave-active {
    transition:
      opacity 0.26s,
      transform 0.34s;
  }
  .digits-enter-active {
    transition-delay: 0.23s;
  }
  .digits-enter-from {
    opacity: 0;
    transform: translateY(9px);
  }
  .digits-leave-to {
    opacity: 0;
    transform: translateY(-7px);
  }
  .mist {
    animation: drift 11s ease-in-out infinite alternate;
  }
  @keyframes drift {
    to {
      transform: translate(-1.6%, 1%) scale(1.09);
      opacity: 0.84;
    }
  }
  .playing header,
  .playing h2 span,
  .playing footer p,
  .playing footer small {
    animation: fade 0.64s 0.45s ease-out backwards;
  }
  .playing h2 span {
    display: block;
    animation-delay: 1.35s;
  }
  .playing footer p {
    animation-delay: 1.85s;
  }
  .playing footer p:nth-child(2) {
    animation-delay: 2.05s;
  }
  .playing footer p:nth-child(3),
  .playing footer small {
    animation-delay: 2.28s;
  }
  .playing time path {
    stroke-dasharray: 1;
    animation: trace 1.45s calc(0.46s + var(--i) * 95ms) cubic-bezier(0.2, 0.56, 0.26, 1) backwards;
  }
  @keyframes trace {
    from {
      stroke-dashoffset: 1;
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
      translate: 0 0.4em;
    }
  }
}
</style>
