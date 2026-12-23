<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { WebRuntimeTaskResult } from '@openchatlab/web-runtime'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { reportRuntimeLog } from '@/services/log-report'

const props = defineProps<{
  autoplay: boolean
  sessionId: string
  rightSpeakerId?: string
  range: { startTs: number; endTs: number }
  months: { month: number; count: number; daily: number[]; topics: string[] }[]
}>()
const emit = defineEmits<{ finish: [] }>()
const { locale, t } = useI18n()
const excerpts = shallowRef<WebRuntimeTaskResult<'analysis.reportMessages'>>()
const dates = computed(() => new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' }))
const activeMonths = props.months
  .filter((m) => m.count > 0)
  .map((m) => {
    const peak = Math.max(...m.daily)
    const activeDays = m.daily.filter(Boolean).length
    let run = 0
    let longest = 0
    let end = 0
    for (const [day, count] of m.daily.entries()) {
      run = count ? run + 1 : 0
      if (run > longest) {
        longest = run
        end = day
      }
    }
    // A week-long streak is worth calling out unless it repeats the active-day total.
    const streak = longest >= 7 && longest < activeDays
    const from = streak ? end - longest + 1 : m.daily.indexOf(peak)
    const to = streak ? end : from
    return { ...m, activeDays, peak, streak, from, to }
  })

function monthHighlight(month: (typeof activeMonths)[number]) {
  const { activeDays, from, to, peak, streak } = month
  const year = new Date(props.range.startTs * 1000).getFullYear()
  const first = new Date(year, month.month, from + 1)
  if (activeDays === 1) {
    return first.toLocaleDateString(locale.value, { month: 'short', day: 'numeric', weekday: 'long' })
  }
  if (streak) {
    return t('browser.report.monthStreak', {
      dates: dates.value.formatRange(first, new Date(year, month.month, to + 1)),
      days: to - from + 1,
    })
  }
  return t(
    'browser.report.monthPeak',
    { date: dates.value.format(first), count: peak.toLocaleString(locale.value) },
    peak
  )
}

const joined = ref(false)
const opening = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const stack = ref<HTMLElement>()
const track = ref<HTMLElement>()
const controller = new AbortController()
let scroll: Animation | undefined

function skip() {
  controller.abort()
  scroll?.cancel()
  excerpts.value = undefined
  emit('finish')
}

async function revealCover() {
  const reel = track.value
  if (!reel || !excerpts.value?.length) return skip()

  // Keep the last bubble anchored while the cover joins the conversation below it.
  const bottom = reel.getBoundingClientRect().bottom
  scroll?.cancel()
  // Keep the visible tail plus a few rows above the mask for viewport changes.
  excerpts.value = excerpts.value.slice(-16)
  joined.value = true
  emit('finish')
  await nextTick()
  if (!stack.value) return
  const shift = bottom - reel.getBoundingClientRect().bottom
  stack.value.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], {
    duration: 1100,
    easing: 'cubic-bezier(.32,0,.18,1)',
  })
}

function play() {
  const reel = track.value
  const windowEl = viewport.value
  if (!reel || !windowEl || !opening.value) return

  const height = windowEl.clientHeight
  const y = Math.max(height * 0.24, (height - reel.offsetHeight) / 2)
  const distance = reel.offsetHeight + 2 * y - height
  const strength = Math.min(1, distance / (height * 3))
  const blank = 500
  const lead = blank + (reel.childElementCount ? 1850 + (1 - strength) * 1100 : 0)
  const acceleration = 8600 * strength
  const braking = 4700 * strength
  // Overlap the speed ramps so each month stays readable without slowing the chat behind it.
  const change = 200
  const show = Math.max(change / 2, acceleration * 0.75)
  const tail = Math.max(change / 2, braking * 0.6)
  const monthTime = activeMonths.some((month) => month.topics.length) ? 1400 : 900
  const duration = Math.max(acceleration + 900 + braking, show + activeMonths.length * monthTime + tail)
  const hide = duration - tail
  const cruise = duration - acceleration - braking

  // Follow the first 18 bubbles until the newest one sits just above the lower edge.
  // Measure the actual rows so wrapped text gets the same time on screen as short replies.
  const anchor = reel.children[Math.min(18, reel.childElementCount) - 1] as HTMLElement | undefined
  const follow = acceleration * 0.6
  const target = anchor ? Math.max(0, y + anchor.offsetTop + anchor.offsetHeight - height * 0.8) : 0

  // The first curve exits at 2.5x its mean speed. Blend into the cruise at matching
  // speeds on both ends, reserving enough distance to brake even on short conversations.
  const halfRamp = (acceleration - follow) / 2
  const slowTime = follow / 2.5 + halfRamp
  const fastTime = halfRamp + cruise + braking / 2
  const initialSpeed = follow ? Math.min((target * 2.5) / follow, distance / (slowTime + fastTime)) : 0
  const speed = (distance - initialSpeed * slowTime) / fastTime
  const blend = speed ? (0.8 * initialSpeed) / (initialSpeed + speed) : 0
  const position = (offset: number) => 'translate3d(0,' + (y - offset) + 'px,0)'
  scroll = reel.animate(
    [
      { transform: position(0), easing: 'cubic-bezier(.37,0,.76,.4)' },
      {
        transform: position((initialSpeed * follow) / 2.5),
        offset: follow / duration,
        easing: `cubic-bezier(.4,${blend},.6,${0.2 + blend})`,
      },
      { transform: position(distance - speed * (cruise + braking / 2)), offset: acceleration / duration },
      {
        transform: position(distance - (speed * braking) / 2),
        offset: 1 - braking / duration,
        easing: 'cubic-bezier(.25,.5,.5,1)',
      },
      { transform: position(distance) },
    ],
    { duration, delay: lead, endDelay: reel.childElementCount ? 1150 : 0, fill: 'both' }
  )
  scroll.onfinish = revealCover

  // Pace the bubbles up to the first month, leaving the first reply 860 ms after the first line.
  const arrivalWindow = 3700 + 4500 * strength
  const decay = 1 - 860 / arrivalWindow
  for (let i = 0; i < Math.min(32, reel.childElementCount); i++) {
    const delay = blank + arrivalWindow * (1 - decay ** i)
    reel.children[i].animate(
      [
        { opacity: 0, transform: 'translateY(18px) scale(.96)' },
        { opacity: 1, transform: 'none' },
      ],
      { delay, duration: 100 + 360 * decay ** i, easing: 'ease-out', fill: 'backwards' }
    )
  }

  const clear = { opacity: 1, filter: 'blur(0px)' }
  const blurred = { opacity: 0.34, filter: 'blur(4px)' }
  windowEl.animate(
    [
      { ...clear, easing: 'cubic-bezier(.98,0,.86,0)' },
      { ...blurred, offset: (show + change) / duration },
      { ...blurred, offset: (hide - change) / duration, easing: 'cubic-bezier(.19,.76,.45,1)' },
      clear,
    ],
    { duration, delay: lead }
  )

  // Adjacent months travel one row together, so their labels never overlap.
  const step = (hide - show) / activeMonths.length
  const length = step + change
  const easing = 'cubic-bezier(.45,0,.25,1)'
  opening.value.querySelectorAll('.month').forEach((element, i) => {
    element.animate(
      [
        { opacity: 0, transform: 'translateY(100%)', easing },
        { opacity: 1, transform: 'none', offset: change / length },
        { opacity: 1, transform: 'none', offset: step / length, easing },
        { opacity: 0, transform: 'translateY(-100%)' },
      ],
      { delay: lead + show + i * step - change / 2, duration: length }
    )
  })
}

onMounted(async () => {
  if (!props.autoplay) return
  const { signal } = controller
  try {
    const result = await useBrowserRuntimeRpc().request(
      'analysis.reportMessages',
      { sessionId: props.sessionId, range: props.range },
      { signal }
    )
    if (signal.aborted) return
    excerpts.value = result
  } catch (error) {
    if (signal.aborted) return
    reportRuntimeLog({
      level: 'debug',
      scope: 'annual-report',
      message: 'Playing monthly counts without excerpts',
      data: { error },
    })
    excerpts.value = []
  }
  await nextTick()
  play()
})
onBeforeUnmount(() => {
  opening.value?.getAnimations({ subtree: true }).forEach((animation) => animation.cancel())
  controller.abort()
})
</script>

<template>
  <slot v-if="!autoplay && !joined" :joined="false" />
  <div v-else ref="opening" class="opening" :class="{ settled: joined }">
    <template v-if="excerpts">
      <div ref="viewport" class="viewport">
        <div ref="stack" class="stack">
          <div ref="track" class="lines">
            <div
              v-for="line in excerpts"
              :key="line.id"
              class="line"
              :class="{ right: line.senderPlatformId === rightSpeakerId }"
            >
              <small>
                <span class="truncate">{{ line.senderName }}</span>
                {{ dates.format(line.timestamp * 1000) }}
              </small>
              <div class="bubble">
                <span class="line-clamp-2">{{ line.content }}</span>
              </div>
            </div>
          </div>
          <slot v-if="joined" :joined="true" />
        </div>
      </div>
      <div v-if="!joined" class="calendar">
        <div v-for="month in activeMonths" :key="month.month" class="month">
          <strong>{{ new Date(2000, month.month).toLocaleDateString(locale, { month: 'short' }) }}</strong>
          <div v-if="month.topics.length" class="topics">
            <template v-for="(word, i) in month.topics" :key="word">
              <span v-if="i" aria-hidden="true">·</span>
              <b class="truncate">{{ word }}</b>
            </template>
          </div>
          <div class="stats">
            {{ t('browser.sessions.messages', { count: month.count.toLocaleString(locale) }, month.count) }}
            <span aria-hidden="true">·</span>
            {{ t('browser.report.chattedDays', { days: month.activeDays }, month.activeDays) }}
          </div>
          <div class="daily" aria-hidden="true">
            <i
              v-for="(count, day) in month.daily"
              :key="day"
              :class="{ quiet: !count, highlighted: day >= month.from && day <= month.to }"
              :style="{ height: (count / month.peak) * 100 + '%' }"
            />
          </div>
          <div v-if="!month.topics.length" class="highlight">
            <UIcon
              :name="
                month.activeDays === 1
                  ? 'i-heroicons-calendar-days-solid'
                  : month.streak
                    ? 'i-heroicons-bolt-solid'
                    : 'i-heroicons-fire-solid'
              "
              class="highlight-icon"
            />
            {{ monthHighlight(month) }}
          </div>
        </div>
      </div>
    </template>
    <button v-if="!joined" type="button" class="skip" @click="skip">
      {{ t('browser.report.skip') }}
      <UIcon name="i-heroicons-forward-solid" />
    </button>
  </div>
</template>

<style scoped>
.opening {
  position: absolute;
  inset: var(--top) 0 0;
  display: grid;
  place-items: center;
  padding-bottom: var(--bottom);
}
.viewport {
  position: absolute;
  inset: 0 0 var(--bottom);
  overflow: clip;
  mask-image: linear-gradient(transparent, black 9%, black 91%, transparent);
}
.settled .viewport {
  bottom: 0;
  padding-bottom: var(--bottom);
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  mask-image: linear-gradient(transparent, black 11%);
}
.settled .stack {
  flex: none;
  margin-block: auto;
}
.lines {
  width: min(88%, 440px);
  margin: auto;
  display: flex;
  flex-direction: column;
  gap: clamp(10px, 4cqw, 22px);
  text-align: left;
}
.line {
  display: flex;
  flex-direction: column;
  align-items: start;
  transform-origin: bottom left;
}
small {
  margin: 0 4px 5px;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 12px;
}
small span {
  max-width: 43cqw;
}
.bubble {
  max-width: 84%;
  border-radius: 19px 19px 19px 4px;
  background: var(--paper);
  box-shadow: 0 4px 20px var(--shadow);
  padding: 11px 16px;
  font-size: clamp(15px, 4.3cqw, 19px);
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.right {
  align-items: end;
  transform-origin: bottom right;
}
.right .bubble {
  border-radius: 19px 19px 4px 19px;
  background: var(--pink);
  color: white;
}
.calendar {
  position: absolute;
  inset: 0 6cqw var(--bottom);
  margin-block: auto;
  height: max-content;
  display: grid;
  overflow: clip;
  text-align: left;
  font-weight: 600;
  font-size: clamp(15px, 4.6cqw, 21px);
  color: var(--accent);
  text-shadow: 0 0 24px var(--paper);
  pointer-events: none;
}
.month {
  grid-area: 1 / 1;
  min-width: 0;
  opacity: 0;
}
.month strong {
  display: block;
  font:
    800 min(29cqw, 20cqh)/1.16 system-ui,
    sans-serif;
  letter-spacing: -0.06em;
}
.topics {
  display: flex;
  align-items: center;
  gap: 0.36em;
  margin-block: 0.5cqh 1cqh;
  font-size: clamp(20px, 6.4cqw, 32px);
  line-height: 1.35;
  color: var(--ink);
}
.topics span {
  color: var(--accent);
}
.topics + .stats {
  font-size: 0.88em;
  color: var(--muted);
}
.stats {
  display: flex;
  align-items: center;
  gap: 2cqw;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.stats span {
  color: var(--accent);
}
.daily {
  display: flex;
  align-items: end;
  width: min(70cqw, 320px);
  height: clamp(25px, 4.5cqh, 46px);
  margin-top: 1.5cqh;
  gap: clamp(2px, 0.65cqw, 3px);
}
.daily i {
  flex: 1;
  min-height: 5px;
  border-radius: 6px;
  background: currentColor;
  opacity: 0.55;
}
.daily .quiet {
  min-height: 3px;
  opacity: 0.18;
}
.daily .highlighted {
  opacity: 1;
}
.highlight {
  display: flex;
  align-items: center;
  gap: 0.4em;
  margin-top: 1.4cqh;
  font-size: clamp(14px, 4cqw, 18px);
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.highlight-icon {
  width: 1.15em;
  height: 1.15em;
  flex-shrink: 0;
  color: var(--accent);
}
.skip {
  position: absolute;
  bottom: calc(12px + env(safe-area-inset-bottom));
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 44px;
  padding: 0 18px;
  background: var(--paper);
  border-radius: 30px;
  font-size: 14px;
  box-shadow: 0 3px 18px var(--shadow);
  animation: show-skip 0.3s 0.7s ease-out backwards;
}
@keyframes show-skip {
  from {
    opacity: 0;
  }
}
@container (height < 450px) {
  .settled .viewport {
    padding-bottom: calc(22px + env(safe-area-inset-bottom));
  }
}
@container (height < 600px) {
  .bubble {
    padding: 6px 13px;
  }
  .bubble span {
    -webkit-line-clamp: 1;
  }
  .lines {
    gap: 8px;
  }
  small {
    margin-bottom: 1px;
  }
}
</style>
