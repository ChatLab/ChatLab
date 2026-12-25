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

const coverDelay = ref<string>()
const opening = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const track = ref<HTMLElement>()
const stream = ref<HTMLElement>()
const skipButton = ref<HTMLButtonElement>()
// Signed widths alternate speakers without replaying any chat text in the loop.
const bubbles = [
  195, -224, 106, 160, -88, 247, -159, -180, 122, -224, -92, 160, -240, 132, 198, -120, 232, -122, 80, -194, 152, 101,
  -246, 164,
]
const controller = new AbortController()

function stop() {
  controller.abort()
  opening.value?.getAnimations({ subtree: true }).forEach((animation) => animation.cancel())
}

function skip() {
  stop()
  coverDelay.value = undefined
  excerpts.value = undefined
  emit('finish')
}

function play() {
  const reel = track.value
  const windowEl = viewport.value
  const belt = stream.value
  if (!reel || !windowEl || !belt || !opening.value || !skipButton.value) return

  // Use the yearly cadence as a baseline for the opening.
  const weights = Array.from({ length: 100 }, (_, i) => {
    if (i < 2) return 80
    if (i >= 40) return 1
    return 80 * (1 / 80) ** ((i - 2) / (40 - 2))
  })
  const unit = 12000 / weights.reduce((sum, weight) => sum + weight, 0)
  const firstGaps = [1000, 900, 850, 800]
  const intervals = weights.map((_, i) => {
    if (i < firstGaps.length) return firstGaps[i]
    // Build up speed gradually before the time-based ramp takes over.
    const rate = 1000 / firstGaps[3] + (i - 3) * 0.23
    return 1000 / rate
  })
  const popCount = 26
  const handoff = 6
  const rampAfter = 15
  const rampDuration = 3400
  const height = windowEl.clientHeight
  const inset = Math.max(24, (height - reel.offsetHeight) / 2)
  const distance = reel.offsetHeight + inset + Math.max(height * 0.24, inset) - height
  const rows = Array.from(reel.children).slice(0, intervals.length) as HTMLElement[]
  const blank = 500
  let intro = blank
  const arrivals = rows.map((row, i) => {
    // Keep the yearly timing budget separate from the speed of each incoming bubble.
    if (i > 0) intro += Math.min(intervals[i], weights[i] * unit)
    const push = Math.max(0, row.offsetTop + row.offsetHeight + 2 * inset - height)
    return { row, time: intro, push }
  })
  if (rows.length && rows.length < intervals.length) intro += blank

  const braking = 4700 * Math.min(1, distance / (height * 3))
  const change = 200
  const tail = Math.max(change / 2, braking * 0.6)
  const monthTime = activeMonths.some((month) => month.topics.length) ? 1400 : 900
  const duration = Math.max(900 + braking, change / 2 + activeMonths.length * monthTime + tail)
  // Speed up the calendar alone, keeping the opening reel and each transition unchanged.
  const monthSpan = (duration - tail - change / 2) / 1.3
  const hide = monthSpan + change / 2

  // Average neighboring stops to keep wrapped replies on the same rhythm.
  const pops = arrivals.slice(0, popCount + handoff).map(({ row, time, push }, i) => ({
    row,
    time,
    push: arrivals[i - 1]?.push && arrivals[i + 1] ? (arrivals[i - 1].push + push + arrivals[i + 1].push) / 3 : push,
  }))
  const position = (offset: number) => 'translate3d(0,' + (inset - offset) + 'px,0)'
  const frames: Keyframe[] = [{ transform: position(0) }]
  const stride = pops.length > 1 ? pops[pops.length - 1].row.offsetTop / (pops.length - 1) : height
  let travelAfterIntro = duration - braking / 2
  if (pops.length >= popCount) {
    // The blur begins 300ms before the first month.
    intro = pops[rampAfter - 1].time + rampDuration + 300
    // A sparse year can have many months but few rows. Leave enough time
    // for the last full bounce before the calendar obscures the reel.
    const rowsLeft = (distance - pops[popCount - 1].push) / stride
    travelAfterIntro = Math.min(travelAfterIntro, rowsLeft * intervals[popCount - 1] - 300)
  }

  // Preserve the opening cadence calculated from the full reel, then hand off
  // to the decorative stream as soon as the first month comes into focus.
  const travelTime = intro + travelAfterIntro
  const total = intro + change + 300
  const riseFactor = 0.85

  // Sparse chats have less distance to scroll. Match the last few gaps to the first push.
  const firstPush = pops.findIndex(({ push }) => push > 0)
  if (firstPush > firstGaps.length) {
    const start = Math.max(firstGaps.length, firstPush - 3)
    const step = Math.max(pops[firstPush].push / riseFactor, pops[firstPush + 1] ? stride : 0)
    const minGap = Math.min(intervals[start - 1], (step * (travelTime - pops[firstPush - 1].time)) / distance)
    for (let i = start; i < firstPush; i++) {
      pops[i].time = pops[i - 1].time + Math.max(intervals[i], minGap)
    }
  }

  let time = intro
  let offset = 0
  let speed = 0
  let acceleration = 0
  let nextPop = 0

  // Linear velocity between keyframes keeps the position and speed continuous.
  function accelerate(end: number, next: number) {
    const mean = (speed + next) / 2
    frames.push({
      transform: position(offset),
      offset: time / total,
      easing: `cubic-bezier(.33333,${speed / (3 * mean)},.66667,${1 - next / (3 * mean)})`,
    })
    offset += mean * (end - time)
    time = end
    speed = next
  }

  // Only the incoming bubble bounces. Keep the full effect through reply 26.
  function pop(at: number, velocity: number) {
    const i = nextPop++
    const transition = Math.max(0, (i + 1 - popCount) / handoff)
    const beat = velocity ? stride / velocity : intervals[i]
    const bounce = Math.max(0, Math.min(1, (i - 3) / 9)) * (1 - transition)
    pops[i].row.animate(
      [
        { opacity: 0, transform: `translateY(20px) scale(${0.95 - 0.2 * bounce})` },
        { opacity: 1, transform: 'none' },
      ],
      {
        delay: at - (transition ** 2 * beat) / 2,
        duration: Math.min(300, Math.max(beat * 0.9, 110 * (1 - transition))),
        easing: 'cubic-bezier(.34,1.56,.64,1)',
        fill: 'backwards',
      }
    )
  }

  // Let the opening replies set the cadence until the list is moving.
  for (const [i, arrival] of pops.entries()) {
    if (i >= rampAfter && speed) break
    let at = arrival.time
    if (arrival.push) {
      const step = arrival.push - offset
      if (!speed) time = pops[i - 1]?.time ?? blank
      // The cadence sets the speed. Wrapped lines take more time to move the
      // extra distance instead of speeding up and slowing down for a single row.
      const cadence = (2 * stride) / (intervals[i] + intervals[i + 1])
      const next = Math.min(cadence, (distance - offset) / (travelTime - time))
      if (!speed) {
        // The first ease starts at rest. Its final slope is 1 / 0.85.
        const rise = step / (riseFactor * next)
        time = Math.max(time, at - rise)
        at = time + rise
        if (at >= intro) break
        frames.push({ transform: position(0), offset: time / total, easing: 'cubic-bezier(.15,0,.575,.5)' })
        time = at
        offset = arrival.push
        speed = next
      } else {
        at = time + (2 * step) / (speed + next)
        if (at >= intro) break
        acceleration = (next - speed) / (at - time)
        accelerate(at, next)
      }
    }

    pop(at, speed)
  }

  // Carry the incoming acceleration into the ramp, capped for short reels.
  const start = time
  const initial = speed
  const ramp = Math.min(rampDuration, intro - start)
  const remaining = travelTime - start
  const carry = Math.max(0, Math.min(acceleration * ramp, (distance - offset) / remaining - initial))
  // The quintic blend averages (initial + cruise) / 2 + carry / 7 over the ramp.
  const cruise = (distance - offset - ramp * (initial / 2 + carry / 7)) / (remaining - ramp / 2)

  const steps = Math.ceil(ramp / 100)
  for (let j = 1; j <= steps; j++) {
    const t = j / steps
    const end = start + t * ramp
    const blend = t ** 3 * (10 - 15 * t + 6 * t * t)
    const incoming = initial + carry * t
    const next = incoming + (cruise - incoming) * blend
    const from = time
    const before = offset
    const entry = speed
    accelerate(end, next)
    // Solve each row's crossing time within this constant-acceleration segment.
    while (nextPop < pops.length && pops[nextPop].push <= offset) {
      const step = pops[nextPop].push - before
      const velocity = Math.sqrt(entry ** 2 + (2 * step * (next - entry)) / (end - from))
      pop(from + (2 * step) / (entry + velocity), velocity)
    }
  }

  // In sparse chats some bubbles only enter the viewport at cruising speed.
  while (nextPop < pops.length) {
    const at = time + (pops[nextPop].push - offset) / cruise
    if (at >= total) break
    pop(at, cruise)
  }
  frames.push(
    { transform: position(offset), offset: time / total },
    { transform: position(offset + (total - time) * cruise) }
  )
  const scroll = reel.animate(frames, { duration: total, fill: 'both' })
  scroll.onfinish = () => {
    excerpts.value = undefined
  }

  const clear = { opacity: 1, filter: 'blur(0px)' }
  windowEl.animate(
    [
      clear,
      { ...clear, offset: (intro - 300) / total },
      { opacity: 0.34, filter: 'blur(4px)', offset: (intro + change) / total },
      { opacity: 0, filter: 'blur(4px)' },
    ],
    { duration: total, fill: 'forwards' }
  )
  // The same loop runs behind every month and the cover. Only its opacity changes.
  belt.style.setProperty('--drift-delay', intro + change + 'ms')
  belt.animate([{ opacity: 0 }, { opacity: 0.34 }], { delay: intro + change, duration: 300, fill: 'both' })
  belt.animate([{ opacity: 0.34 }, { opacity: 0.23 }], {
    delay: intro + hide - 210,
    duration: 1380,
    fill: 'forwards',
  })

  // Adjacent months travel one row together, so their labels never overlap.
  const step = monthSpan / activeMonths.length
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
      { delay: intro + i * step, duration: length }
    )
  })

  // Queue the cover up front, starting halfway through the last month's exit.
  coverDelay.value = intro + hide + 'ms'
  const fade = skipButton.value.animate([{ opacity: 1 }, { opacity: 0 }], {
    delay: intro + hide + 2420,
    duration: 400,
    fill: 'forwards',
  })
  fade.onfinish = () => emit('finish')
}

onMounted(async () => {
  if (!props.autoplay) return
  if (!activeMonths.length) return skip()
  const { signal } = controller
  let messages: WebRuntimeTaskResult<'analysis.reportMessages'> = []
  try {
    messages = await useBrowserRuntimeRpc().request(
      'analysis.reportMessages',
      { sessionId: props.sessionId, range: props.range },
      { signal }
    )
  } catch (error) {
    if (signal.aborted) return
    reportRuntimeLog({
      level: 'debug',
      scope: 'annual-report',
      message: 'Playing monthly counts without excerpts',
      data: { error },
    })
  }
  if (signal.aborted) return
  excerpts.value = messages
  await nextTick()
  play()
})
onBeforeUnmount(stop)
</script>

<template>
  <slot v-if="!autoplay && !coverDelay" :joined="false" />
  <div v-else ref="opening" class="opening" :style="{ '--cover-delay': coverDelay }">
    <div v-if="excerpts" ref="viewport" class="viewport">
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
    </div>
    <div class="stream" aria-hidden="true">
      <div ref="stream" class="belt">
        <div v-for="copy in 2" :key="copy">
          <div v-for="(width, i) in bubbles" :key="i" class="line ghost" :class="{ right: width < 0 }">
            <div class="bubble" :class="{ long: Math.abs(width) > 230 }" :style="{ width: Math.abs(width) + 'px' }" />
          </div>
        </div>
      </div>
    </div>
    <slot v-if="coverDelay" :joined="true" />
    <div v-if="autoplay" class="calendar">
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
    <button v-if="autoplay" ref="skipButton" type="button" class="skip" @click="skip">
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
  padding-bottom: calc(8 * var(--u) + env(safe-area-inset-bottom));
}
.viewport {
  position: absolute;
  inset: 0 0 var(--bottom);
  overflow: clip;
  mask-image: linear-gradient(transparent, black 24px, black calc(100% - 24px), transparent);
}
.stream {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: clip;
  mask-image: linear-gradient(transparent, black 10%, black 86%, transparent);
}
.stream::after {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse 66% 39% at 50% 46%, var(--base), transparent);
  animation: fade-in 1s ease-out var(--cover-delay) backwards;
}
.belt {
  width: min(88%, 440px);
  margin: auto;
  filter: blur(4px);
  opacity: 0;
  animation: drift 1192ms linear var(--drift-delay) infinite;
  animation-play-state: var(--drift-state, running);
}
@keyframes drift {
  to {
    transform: translateY(-50%);
  }
}
.ghost {
  padding: 10px 0 12px;
}
.ghost::before {
  content: '';
  width: 66px;
  height: 6px;
  margin: 0 4px 10px;
  background: var(--muted);
  opacity: 0.62;
}
.ghost .bubble {
  padding: 18px 16px;
}
.ghost .bubble::before,
.ghost .long::after {
  content: '';
  display: block;
  height: 11px;
  border-radius: 6px;
  opacity: 0.58;
  background: repeating-linear-gradient(90deg, currentColor 0 11px, transparent 11px 14px);
}
.ghost .long::after {
  width: 62%;
  margin-top: 10px;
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
  animation: fade-in 0.3s 0.7s ease-out backwards;
}
@keyframes fade-in {
  from {
    opacity: 0;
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
