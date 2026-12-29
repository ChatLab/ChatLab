<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { usePreferredReducedMotion, useResizeObserver } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const { week, year, language, peakDate } = defineProps<{
  week: NonNullable<AnnualReport['week']>
  year: number
  language: string
  peakDate: string
}>()
const { t } = useI18n()
const motion = usePreferredReducedMotion()
const surface = ref<HTMLCanvasElement>()
const plot = ref<HTMLElement>()
const top = Math.max(...week.counts)
const digits = top.toLocaleString(language).length
const palette = ['255,174,61', '255,115,166', '255,183,66', '255,104,47', '255,163,57', '255,132,197', '255,129,91']
const days = week.counts.map((n, i) => {
  const d = new Date(year, week.start.month, week.start.day + i)
  const md = d.getMonth() + 1 + '.' + String(d.getDate()).padStart(2, '0')
  const date = d.toLocaleDateString(language, { month: 'short', day: 'numeric' })
  const peak = d.getTime() === new Date(peakDate + 'T00:00:00').getTime()
  const standout = n === top && week.counts.every((v, j) => Math.abs(i - j) !== 1 || v < 0.78 * top)
  const tint = n === top ? '255,89,42' : palette[i]
  return { n, md, date, peak, standout, tint, count: n.toLocaleString(language) }
})
const selected = ref(-1)
let frame = 0
let entered = false
function light(replay = -1) {
  const canvas = surface.value,
    field = plot.value
  if (!canvas || !field) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  const ground = field.offsetTop + field.offsetHeight,
    step = field.offsetWidth / 7
  if (!h || !w || !step) return
  const start = performance.now()
  const still = motion.value === 'reduce' || (entered && replay < 0)
  entered = true
  cancelAnimationFrame(frame)
  canvas.width = w * ratio
  canvas.height = h * ratio
  ctx.scale(ratio, ratio)
  const layer = ctx
  layer.globalCompositeOperation = 'lighter'
  const flowers = days.map(({ n, tint, standout }, i) => {
    const delay = n === top ? 1190 : 480 + i * 88
    const x = field.offsetLeft - canvas.offsetLeft + (i + 0.5) * step,
      y = ground - (n / top) * field.offsetHeight
    const radius = Math.min(
      (standout ? (field.offsetHeight < 126 ? 0.725 : 1.1) : 0.58) * step,
      field.offsetTop - 9,
      (standout ? 1.05 : 0.6) * (ground - y) + 5
    )
    return { n, x, y, tint, radius, delay, hot: n === top }
  })
  function glow(x: number, y: number, r: number, tint: string, power: number) {
    const light = layer.createRadialGradient(x, y, 0, x, y, r)
    light.addColorStop(0, 'rgba(' + tint + ',' + power + ')')
    light.addColorStop(0.22, 'rgba(' + tint + ',' + power * 0.4 + ')')
    light.addColorStop(1, 'rgba(' + tint + ',0)')
    layer.fillStyle = light
    layer.fillRect(x - r, y - r, r * 2, r * 2)
  }
  function draw(now: number) {
    const elapsed = now - start
    layer.clearRect(0, 0, w, h)
    for (const [i, { n, x, y, tint, radius, delay, hot }] of flowers.entries()) {
      if (!n) continue
      const age = still ? 2500 : replay < 0 ? elapsed - delay : replay === i ? elapsed : 2500
      if (age < 0) continue
      const flight = 1 - Math.pow(1 - Math.min(age / 440, 1), 2)
      const tip = ground - (ground - y) * flight
      const bloom = Math.max(0, Math.min(1, (age - 390) / 800))
      const burst = 1 - Math.pow(1 - bloom, 2.8)
      const flash = 4 * burst * (1 - burst)
      const accent = 'rgb(' + tint + ')'
      const line = (dx: number, dy: number, bend: number) => {
        layer.beginPath()
        layer.moveTo(x, tip)
        layer.quadraticCurveTo(x + dx / 2, tip + dy / 2, x + dx, tip + dy + bend)
        layer.stroke()
      }
      // The launch height is linear in the daily count. The bloom is purely decorative.
      layer.globalAlpha = Math.min(age / 140, 1)
      glow(x, ground, step * 0.58, tint, 0.78)
      layer.fillStyle = accent
      for (let j = 0; j < 4; j++) {
        const thin = hot ? 3 : 1.7
        layer.globalAlpha = flight * [0.055, 0.16, 0.44, 1][j]
        const size = thin * 2 ** (3 - j)
        layer.fillRect(x - size * 0.27, tip, size * 0.54, ground - tip)
      }
      layer.globalAlpha = 1
      layer.fillStyle = '#fff2cd'
      layer.fillRect(x - 0.42, tip, 0.84, ground - tip)
      if (burst > 0) {
        glow(x, tip, radius * (1 + flash * 0.55), tint, 0.39 + flash * 0.55)
        const count = hot ? 70 : 41
        for (let j = 0; j < count; j++) {
          const a = j * 2.4 + i * 0.59 + 0.12 * Math.sin(7 * j),
            speed = 0.66 + 0.34 * Math.cos(j * 1.77) ** 2
          const dx = radius * Math.cos(a) * speed * burst,
            dy = radius * (Math.sin(a) * 0.84 - 0.32) * speed * burst
          const fall = radius * 0.38 * burst * burst * speed
          layer.globalAlpha = (0.49 + flash * 0.38 + 0.16 * Math.sin(j * 1.6)) * Math.min(1, burst * 6)
          layer.lineWidth = hot ? 1.26 : 0.94
          layer.strokeStyle = accent
          line(dx, dy, fall)
          layer.strokeStyle = '#fff0b4'
          layer.lineWidth = 0.32
          line(dx, dy, fall)
          layer.globalAlpha = 0.62
          layer.fillStyle = j % 3 ? accent : '#fff4bd'
          layer.fillRect(x + dx, tip + dy + fall, 1, 1)
          layer.globalAlpha = 0.41
          layer.fillRect(x + dx * 1.13, tip + dy * 1.13 + fall * 1.32, 0.87, 0.87)
        }
      }
      layer.globalAlpha = 1
      glow(x, tip, step * (0.25 + flash * 0.4), tint, 1)
      glow(x, tip, step * 0.115, '255,230,143', 1)
      layer.fillStyle = '#fff9c7'
      layer.beginPath()
      layer.arc(x, tip, hot ? 2.2 : 1.45, 0, Math.PI * 2)
      layer.fill()
      // Slender, broken reflections calm down as the last sparks settle.
      for (let j = 0; j < h - ground - 3; j += 0.87) {
        const t = j / (h - ground)
        const drift = Math.sin(j * 2 + i + Math.min(1, age / 1700) * 8)
        const width = (0.11 + 0.11 * drift + 0.26 * t) * step * (hot ? 1.6 : 1)
        layer.globalAlpha = flight * (1 - t) * (0.76 + 0.18 * drift)
        layer.fillStyle = accent
        layer.fillRect(x + step * 0.18 * Math.sin(i + j * 9) * (0.35 + t) - width / 2, ground + 2 + j, width, 0.67)
        layer.fillStyle = '#ffdda5'
        layer.fillRect(x + 3 * drift - width * 0.19, ground + 2 + j, width * 0.34, 0.55)
      }
      layer.globalAlpha = 1
    }
    if (!still && elapsed < (replay < 0 ? 2910 : 1710)) frame = requestAnimationFrame(draw)
  }
  draw(start)
}
useResizeObserver(surface, () => light())
watch(motion, () => light())
onBeforeUnmount(() => cancelAnimationFrame(frame))
function replay(i: number) {
  selected.value = i
  light(i)
}
</script>
<template>
  <div class="fire" :class="{ long: digits > 4 }">
    <canvas ref="surface" aria-hidden="true" />
    <ol ref="plot" class="week">
      <li
        v-for="(d, i) in days"
        :key="i"
        :class="{ hot: d.n === top, close: d.n === top && !d.standout }"
        :style="{ '--level': (100 * d.n) / top + '%', '--delay': (d.n === top ? 1.59 : 0.85 + i * 0.088) + 's' }"
      >
        <button
          type="button"
          :aria-label="d.date + ' · ' + t('browser.sessions.messages', { count: d.count }, d.n)"
          :disabled="!d.n"
          @click="replay(i)"
        >
          <b :class="{ large: d.standout }">{{ d.count }}</b>
          <small>{{ d.md }}</small>
          <i v-if="d.peak" class="peak-flare" aria-hidden="true" />
        </button>
      </li>
    </ol>
    <p aria-live="polite">
      {{
        selected < 0
          ? t('browser.report.highlights.weekHint')
          : days[selected].date +
            ' · ' +
            t('browser.sessions.messages', { count: days[selected].count }, days[selected].n)
      }}
    </p>
  </div>
</template>
<style scoped>
.fire {
  position: relative;
  --step: calc(var(--measure) / 7);
  --crown: min(9.6cqh, var(--step) * 1.7);
  --reflection: min(13.3cqh, 142px);
  height: 100%;
  min-height: 0;
}
canvas {
  position: absolute;
  top: 0;
  left: -10%;
  width: 120%;
  height: 100%;
  pointer-events: none;
}
.week {
  position: absolute;
  inset: var(--crown) 0 var(--reflection);
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  list-style: none;
  padding: 0;
  margin: 0;
}
.week::before {
  content: '';
  position: absolute;
  bottom: 0;
  height: 1.15px;
  background: linear-gradient(90deg, transparent, #ffde98 16%, #fff 50%, #ffcb74 84%, transparent);
  box-shadow: 0 0 5px 1px #ff8c4688;
  inset-inline: -20%;
}
li {
  position: relative;
  text-shadow: 0 1px 5px #130a35;
}
button {
  width: 100%;
  height: 100%;
  cursor: pointer;
  color: inherit;
}
button:disabled {
  cursor: default;
}
button::before {
  content: '';
  position: absolute;
  inset: calc(-1 * var(--crown)) 0 -20px;
}
b,
small {
  position: absolute;
  left: 50%;
  translate: -50% 0;
  font-weight: 650;
  font-variant-numeric: lining-nums tabular-nums;
  white-space: nowrap;
}
b {
  bottom: calc(var(--level) + min(var(--crown) * 0.42, var(--step) * 0.55));
  font-size: clamp(15px, 4.8 * var(--u), 23px);
}
.large {
  bottom: calc(var(--level) + min(var(--crown) * 0.57, var(--step) * 0.94));
}
.hot b {
  font-size: clamp(19px, 6.3 * var(--u), 30px);
  text-shadow: 0 1px 5px #190842;
}
.close b {
  font-size: clamp(14px, 4.55 * var(--u), 22px);
}
.long b {
  font-size: clamp(10px, 3 * var(--u), 15px);
}
small {
  top: calc(100% + 4px);
  font-size: clamp(12px, 3.5 * var(--u), 17px);
  text-shadow:
    0 0 4px #0b073b,
    0 0 5px #100732;
}
.peak-flare {
  opacity: 0;
  translate: -50% 50%;
  border-radius: 50%;
  background: #ff9257;
  box-shadow:
    0 0 8px #fff3c5,
    0 0 24px #ff8021;
  position: absolute;
  left: 50%;
  bottom: var(--level);
  width: 11px;
  height: 11px;
}
p {
  position: absolute;
  bottom: 0;
  width: 100%;
  font-size: clamp(12px, 3.25 * var(--u), 15px);
  text-shadow: 0 1px 5px #061038;
}
@container (width>=520px) and (height <590px) {
  .fire {
    --crown: 14cqh;
    --reflection: 14cqh;
    --step: 7cqw;
  }
  small {
    font-size: 11px;
  }
}
@container (height<470px) {
  .hot b {
    font-size: 15px;
  }
  b {
    font-size: 13px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  b {
    animation: light 0.42s var(--delay) ease-out both;
  }
  @keyframes light {
    from {
      transform: translateY(6px);
      opacity: 0;
    }
  }
}
</style>
