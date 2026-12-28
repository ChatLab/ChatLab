<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { WebRuntimeTaskResult } from '@openchatlab/web-runtime'
import { useBrowserRuntimeRpc } from '@/services/browser-runtime/service'
import { reportRuntimeLog } from '@/services/log-report'
import OpeningMonths from './annual/OpeningMonths.vue'
import type { AnnualReport } from './useAnnualReport'

const props = defineProps<{
  autoplay: boolean
  sessionId: string
  platform: string
  rightSpeakerId?: string
  range: { startTs: number; endTs: number }
  months: AnnualReport['months']
}>()
const emit = defineEmits<{ finish: [] }>()
const { locale, t } = useI18n()
const excerpts = shallowRef<WebRuntimeTaskResult<'analysis.reportMessages'>>()
const dates = computed(() => new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' }))
const firstTime = computed(() => {
  const first = excerpts.value?.[0]
  if (!first) return
  const instant = new Date(first.timestamp * 1000)
  return {
    iso: instant.toISOString(),
    date: instant.toLocaleDateString(locale.value, { year: 'numeric', month: 'short', day: 'numeric' }),
    clock: instant.toLocaleTimeString(locale.value, {
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
  }
})
const activeMonths = props.months.filter((m) => m.count > 0)
const calendar = ref<InstanceType<typeof OpeningMonths>>()
const coverDelay = ref<string>()
const opening = ref<HTMLElement>()
const backdrop = ref<HTMLElement>()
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

// Type in the middle of the screen, then settle into the first message's own date label.
function typeFirstTime(stamp: HTMLTimeElement, viewport: DOMRect, inset: number) {
  const label = stamp.getBoundingClientRect()
  const x = viewport.left + viewport.width / 2 - (label.left + label.width / 2)
  const y = viewport.top + viewport.height * 0.46 - (label.top + inset + label.height / 2)
  const scale = Math.min(2.25, (viewport.width * 0.84) / label.width)
  const clock = stamp.querySelector('b')!
  const caret = stamp.querySelector('i')!
  // Measure the finished line once so neither punctuation nor the clock shifts earlier digits.
  let at = 240
  const letters = Array.from(stamp.querySelectorAll('span'), (char) => {
    if (char === clock.firstElementChild) at += 130
    const delay = at
    at += char.classList.contains('unit') || char.textContent === ':' ? 110 : 66
    return { char, delay, left: char.getBoundingClientRect().right - label.left }
  })
  const settle = at + 390
  const stops: Keyframe[] = [{ transform: 'none', offset: 0, easing: 'steps(1, end)' }]
  for (const { char, left, delay } of letters) {
    char.animate([{ opacity: 0 }, { opacity: 1 }], { delay, duration: 65, fill: 'backwards' })
    stops.push({ transform: `translateX(${left}px)`, offset: delay / settle, easing: 'steps(1, end)' })
  }
  caret.animate(stops, { duration: settle })
  caret.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.92 }, { opacity: 0 }], {
    duration: settle,
  })
  const move = { delay: settle, duration: 780, easing: 'cubic-bezier(.65,0,.22,1)', fill: 'backwards' } as const
  backdrop.value?.animate([{ opacity: 0 }, { opacity: 1 }], move)
  stamp.animate(
    [
      { transform: `translate(${x}px,${y}px) scale(${scale})`, color: 'var(--ink)' },
      { transform: 'none', color: 'var(--muted)' },
    ],
    move
  )
  clock.animate([{ color: 'var(--accent)' }, { color: 'var(--muted)' }], move)
  return settle + move.duration - 120
}

function play() {
  const reel = track.value
  const windowEl = viewport.value
  const belt = stream.value
  if (!reel || !windowEl || !belt || !opening.value || !skipButton.value || !calendar.value) return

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
  const stamp = reel.querySelector('time')
  const firstAt = stamp ? typeFirstTime(stamp, windowEl.getBoundingClientRect(), inset) : blank
  let intro = firstAt
  const arrivals = rows.map((row, i) => {
    // Keep the yearly timing budget separate from the speed of each incoming bubble.
    if (i > 0) intro += Math.min(intervals[i], weights[i] * unit)
    const push = Math.max(0, row.offsetTop + row.offsetHeight + 2 * inset - height)
    return { row, time: intro, push }
  })
  // Leave a lone reply on screen for a full beat before the calendar fades in.
  if (rows.length && rows.length < intervals.length) intro += rows.length === 1 ? firstGaps[0] + 300 : blank

  const braking = 4700 * Math.min(1, distance / (height * 3))
  const change = 200
  const tail = Math.max(change / 2, braking * 0.6)
  // Keep the original travel budget for the bubbles, independent of the new calendar speed.
  const monthTime = activeMonths.some((month) => month.topics.length) ? 1400 : 900
  const duration = Math.max(900 + braking, change / 2 + activeMonths.length * monthTime + tail)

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
    const { row } = pops[i]
    // The timestamp is already in place when the first speaker and bubble appear.
    if (i === 0) {
      row.querySelector('small > span')!.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay: at,
        duration: 200,
        fill: 'backwards',
      })
    }
    const target = i === 0 ? row.querySelector('.bubble')! : row
    target.animate(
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
      if (!speed) time = pops[i - 1]?.time ?? firstAt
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

  // Let the report colors return as the real messages blur into the calendar.
  backdrop.value?.animate([{ opacity: 1 }, { opacity: 0 }], {
    delay: intro - 600,
    duration: 600 + change,
    easing: 'ease-in-out',
    fill: 'forwards',
  })
  // Start the loop behind the live bubbles before crossfading the two moving layers.
  const crossfade = intro - 90
  const overlap = 300
  const clear = { opacity: 1, filter: 'blur(0px)' }
  windowEl.animate(
    [
      clear,
      { ...clear, offset: (intro - 400) / total },
      { opacity: 0.34, filter: 'blur(4px)', offset: crossfade / total },
      { opacity: 0, filter: 'blur(4px)', offset: (crossfade + overlap) / total },
      { opacity: 0, filter: 'blur(4px)' },
    ],
    { duration: total, fill: 'forwards' }
  )
  // The same loop runs behind every month and the cover. Only its opacity changes.
  const coverAt = calendar.value.play(intro)
  belt.style.setProperty('--drift-delay', intro - 450 + 'ms')
  belt.animate([{ opacity: 0 }, { opacity: 0.34 }], { delay: crossfade, duration: overlap, fill: 'both' })
  belt.animate([{ opacity: 0.34 }, { opacity: 0.23 }], {
    delay: coverAt - 210,
    duration: 1380,
    fill: 'forwards',
  })

  coverDelay.value = coverAt + 'ms'
  const fade = skipButton.value.animate([{ opacity: 1 }, { opacity: 0 }], {
    delay: coverAt + 2420,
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
  <div
    ref="opening"
    class="opening"
    :data-platform="platform.trim().toLowerCase()"
    :style="{ '--cover-delay': coverDelay }"
  >
    <div v-if="excerpts?.length" ref="backdrop" class="chat-backdrop" />
    <div v-if="excerpts" ref="viewport" class="viewport">
      <div ref="track" class="lines">
        <div
          v-for="(line, i) in excerpts"
          :key="line.id"
          class="line"
          :class="{ right: line.senderPlatformId === rightSpeakerId }"
        >
          <small>
            <span class="truncate">{{ line.senderName }}</span>
            <time
              v-if="i === 0 && firstTime"
              :datetime="firstTime.iso"
              :aria-label="`${firstTime.date} ${firstTime.clock}`"
            >
              <span v-for="(char, j) in firstTime.date" :key="j" :class="{ unit: /[年月日]/.test(char) }">
                {{ char }}
              </span>
              <b>
                <span v-for="(char, j) in firstTime.clock" :key="j">{{ char }}</span>
              </b>
              <i aria-hidden="true" />
            </time>
            <template v-else>{{ dates.format(line.timestamp * 1000) }}</template>
          </small>
          <div class="bubble">
            <span class="line-clamp-2">{{ line.content }}</span>
          </div>
        </div>
      </div>
    </div>
    <div v-if="autoplay || coverDelay" class="stream" aria-hidden="true">
      <div ref="stream" class="belt">
        <div v-for="copy in 2" :key="copy">
          <div v-for="(width, i) in bubbles" :key="i" class="line ghost" :class="{ right: width < 0 }">
            <div class="bubble" :style="{ width: Math.abs(width) + 'px' }">
              <span v-if="Math.abs(width) > 230" />
            </div>
          </div>
        </div>
      </div>
    </div>
    <OpeningMonths ref="calendar" :months="months" :playing="autoplay">
      <slot v-if="!autoplay || coverDelay" :joined="!!coverDelay" />
    </OpeningMonths>
    <button v-if="autoplay" ref="skipButton" type="button" class="skip" @click="skip">
      {{ t('browser.report.skip') }}
      <UIcon name="i-heroicons-forward-solid" />
    </button>
  </div>
</template>

<style scoped>
.opening {
  --winter: light-dark(#5484e7, #91c7ff);
  --spring: light-dark(#ef6392, #ffa3c9);
  --summer: light-dark(#10acaa, #65eee6);
  --autumn: light-dark(#ed8536, #ffc388);
  --chat-bg: light-dark(#f0f3f7, #171b22);
  --received: light-dark(#fff, #2c3038);
  --sent: light-dark(#d9eaff, #28527e);
  --chat-meta: light-dark(#61666c, #afb6bc);
  position: absolute;
  inset: var(--top) 0 0;
  display: grid;
  place-items: center;
  padding-bottom: calc(8 * var(--u) + env(safe-area-inset-bottom));
}
.opening[data-platform='weixin'],
.opening[data-platform='wechat'] {
  --chat-bg: light-dark(#ededed, #111);
  --received: light-dark(#fff, #2c2c2c);
  --sent: light-dark(#95ec69, #38a569);
  --sent-text: #0b190e;
  --bubble-radius: 5px;
  --tail-top: min(50% - 7px, 1em);
  --tail: path('M10 0V14L2 8Q1 7 2 6Z');
}
.opening[data-platform='whatsapp'] {
  --chat-bg: light-dark(#efeae2, #0b141a);
  --received: light-dark(#fff, #202c33);
  --sent: light-dark(#d9fdd3, #005c4b);
  --bubble-radius: 9px;
  --tail: path('M18 0H2Q0 0 1.5 2.3L8 11H18Z');
}
.opening[data-platform='line'] {
  --chat-bg: light-dark(#94b2d9, #192333);
  --sent: light-dark(#87e65a, #72ce50);
  --sent-text: #10200e;
  --chat-meta: light-dark(#293f5e, #b2bfd4);
  --bubble-radius: 18px;
  --tail: path('M3 1Q9 4 17 4V15Q7 13 3 1Z');
}
.chat-backdrop {
  position: absolute;
  inset: calc(-1 * var(--top)) 0 0;
  background: var(--chat-bg);
  pointer-events: none;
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
.ghost .bubble span {
  content: '';
  display: block;
  height: 11px;
  border-radius: 6px;
  opacity: 0.58;
  background: repeating-linear-gradient(90deg, currentColor 0 11px, transparent 11px 14px);
}
.ghost .bubble span {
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
  --muted: var(--chat-meta);
  display: flex;
  flex-direction: column;
  align-items: start;
  color: light-dark(#111b21, #f1f4f6);
  transform-origin: bottom left;
}
small {
  margin: 0 4px 5px;
  max-width: calc(100% - 8px);
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 12px;
}
small > span {
  max-width: 43cqw;
}
time {
  position: relative;
  display: flex;
  flex: none;
  align-items: baseline;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: pre;
  letter-spacing: 0.025em;
}
time .unit {
  margin: 0 0.1em;
  font-size: 0.82em;
  font-weight: 400;
}
time b {
  display: flex;
  margin-left: 0.5em;
  font-weight: inherit;
}
time i {
  position: absolute;
  inset: 0.23em auto 0.23em 1px;
  width: 1px;
  background: var(--accent);
  box-shadow: 0 0 5px var(--accent);
  opacity: 0;
}
.bubble {
  position: relative;
  max-width: 84%;
  border-radius: var(--bubble-radius, 19px 19px 19px 4px);
  background: var(--received);
  box-shadow: 0 1px 3px #00000010;
  padding: 11px 16px;
  font-size: clamp(15px, 4.3cqw, 19px);
  line-height: 1.45;
  overflow-wrap: anywhere;
}
/* The tail overlaps the bubble at x = 8 so the join stays solid during the bounce. */
.bubble::after {
  content: '';
  position: absolute;
  top: var(--tail-top, 0);
  left: -8px;
  width: 18px;
  height: 16px;
  background: inherit;
  clip-path: var(--tail, inset(50%));
}
.right {
  align-items: end;
  transform-origin: bottom right;
}
.right .bubble {
  border-radius: var(--bubble-radius, 19px 19px 4px 19px);
  background: var(--sent);
  color: var(--sent-text, inherit);
}
.right .bubble::after {
  left: auto;
  right: -8px;
  transform: scaleX(-1);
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
