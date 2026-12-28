<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'

const props = defineProps<{ months: AnnualReport['months']; playing: boolean }>()
const { t, locale } = useI18n()
const stage = ref<HTMLElement>()
const numbers = new Intl.NumberFormat(locale.value)
const monthName = new Intl.DateTimeFormat(locale.value, { month: 'short' })
const shortDate = new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' })
const seasonNames = ['winter', 'spring', 'summer', 'autumn', 'winter']

// Keep quiet months between the first and last conversations on the rolling strip.
const first = props.months.findIndex((m) => m.count > 0)
const last = props.months.findLastIndex((m) => m.count > 0)
const months = props.months.slice(first, last + 1).map((data) => {
  const name = monthName.format(new Date(2000, data.month, 1))
  return {
    data,
    name,
    number: String(data.month + 1).padStart(2, '0'),
    label: name.replace(/^\d+/, ''),
    season: Math.floor((data.month + 1) / 3),
  }
})

// The two winters are separate stretches of the same calendar year.
const seasons = seasonNames.flatMap((name, index) => {
  const group = months.filter((m) => m.season === index)
  if (!group.length) return []
  const start = group[0]
  const end = group[group.length - 1]
  let count = 0,
    characters = 0,
    images = 0,
    peak = 0
  let date = ''
  for (const { data } of group) {
    count += data.count
    characters += data.characters
    images += data.images
    data.daily.forEach((n, day) => {
      if (n <= peak) return
      peak = n
      date = shortDate.format(new Date(2000, data.month, day + 1))
    })
  }
  const details: string[] = []
  if (characters) details.push(t('browser.report.seasonCharacters', { count: numbers.format(characters) }, characters))
  if (images) details.push(t('browser.report.seasonPictures', { count: numbers.format(images) }, images))
  return [
    {
      name,
      from: start.data.month - first,
      to: end.data.month - first + 1,
      range: start === end ? start.name : start.name + ' – ' + end.name,
      messages: count ? t('browser.sessions.messages', { count: numbers.format(count) }, count) : '',
      details,
      peak:
        peak && (peak < count || !details.length)
          ? t('browser.report.monthPeak', { date, count: numbers.format(peak) }, peak)
          : '',
    },
  ]
})
const lastSeason = seasons[seasons.length - 1]

function pointStyle(i: number) {
  return {
    left: ((i * 37) % 100) + '%',
    top: 14 + ((i * i * 19) % 67) + '%',
    animationDelay: -i * 0.81 + 's',
  }
}

function play(start: number) {
  const root = stage.value!
  const step = 600
  const duration = months.length * step
  // Leave time to read the short winter stretches without stopping at every month.
  const lead = Math.max(0, 1480 - seasons[0].to * step)
  const hold = Math.max(280, 1550 - (lastSeason.to - lastSeason.from) * step - (seasons.length === 1 ? lead : 0))
  const coverAt = start + lead + duration + hold
  const ease = 'cubic-bezier(.22,.68,.21,1)'
  // The cover keeps the last season's light and the moving trail.
  root.style.setProperty('--month-delay', start + 'ms')
  root.animate([{ opacity: 0 }, { opacity: 1 }], { delay: start, duration: 300, fill: 'forwards' })

  const roll: Keyframe[] = [{ transform: 'translateY(48%)', offset: 0, easing: 'cubic-bezier(.2,.58,.55,.78)' }]
  const colors: Keyframe[] = []
  const motion = { delay: start, duration: lead + duration, fill: 'both' } as const
  months.forEach(({ season }, index) => {
    const offset = (lead + (index + 0.5) * step) / motion.duration
    roll.push({
      transform: `translateY(${-100 * index}%)`,
      offset,
      easing: 'cubic-bezier(.42,.1,.58,.9)',
    })
    colors.push({ color: `var(--${seasonNames[season]})`, offset })
  })
  roll.push({ transform: `translateY(${-100 * (months.length - 1) - 12}%)`, offset: 1 })
  root.querySelector('.strip')!.animate(roll, motion)
  root.animate([{ ...colors[0], offset: 0 }, ...colors, { ...colors[colors.length - 1], offset: 1 }], motion)

  // Prepare the light levels once. A rolling window keeps individual busy days from flickering.
  const totals = [0]
  const offsets = [0]
  let peak = 0,
    peakAt = 0
  months.forEach(({ data }, i) => {
    data.daily.forEach((count, day) => {
      totals.push(totals[totals.length - 1] + count)
      offsets.push((lead + (i + (day + 1) / data.daily.length) * step) / motion.duration)
      if (count > peak) {
        peak = count
        peakAt = lead + (i + (day + 0.5) / data.daily.length) * step
      }
    })
  })
  const density = totals.map((_, i) => totals[Math.min(i + 6, totals.length - 1)] - totals[Math.max(i - 6, 0)])
  const brightest = Math.max(...density)
  root.querySelectorAll('.lights').forEach((layer, i) => {
    layer.animate(
      density.map((n, day) => ({
        opacity: Math.max(i ? 0 : 0.32, Math.min(1, 3 * Math.sqrt(n / brightest) - i)),
        offset: offsets[day],
      })),
      motion
    )
  })
  root.querySelector('.flare')!.animate(
    [
      { opacity: 0, transform: 'scale(.2)' },
      { opacity: 0.85, transform: 'scale(.8)', offset: 0.38 },
      { opacity: 0, transform: 'scale(1.5)' },
    ],
    { delay: start + peakAt - 310, duration: 860 }
  )
  root.querySelectorAll('.season').forEach((panel, i) => {
    const { from, to } = seasons[i]
    const enter = start + (from ? lead + from * step : 30)
    const exit = to === months.length ? coverAt + 80 : start + lead + to * step
    panel.querySelectorAll('.line').forEach((line, j) => {
      const delay = enter + j * 46
      const length = exit - delay
      line.animate(
        [
          { opacity: 0, transform: 'translateY(14px)', easing: ease },
          { opacity: 1, transform: 'none', offset: 260 / length },
          { opacity: 1, transform: 'none', offset: 1 - 180 / length },
          { opacity: 0, transform: 'translateY(-10px)' },
        ],
        { delay, duration: length }
      )
    })
  })
  root.querySelector('.month:last-child')!.animate([{ transform: 'none' }, { transform: 'translateY(-100%)' }], {
    delay: coverAt - 400,
    duration: 660,
    easing: 'cubic-bezier(.52,.03,.32,1)',
    fill: 'forwards',
  })
  root.querySelector('.trail')!.animate([{ transform: 'none' }, { transform: 'translateY(-24%)' }], {
    delay: coverAt - 200,
    duration: 2780,
    easing: 'ease-in-out',
    fill: 'forwards',
  })
  return coverAt
}

defineExpose({ play })
</script>

<template>
  <div
    ref="stage"
    class="calendar"
    :class="{ playing }"
    :style="{ '--last-season': `var(--${lastSeason?.name ?? 'winter'})` }"
  >
    <div class="composition" aria-hidden="true">
      <div v-if="playing" class="dates">
        <div class="strip">
          <div v-for="month in months" :key="month.number" class="month">
            <strong>{{ month.number }}</strong>
            <small>{{ month.label }}</small>
          </div>
        </div>
      </div>
      <div v-if="playing" class="flare" />
      <svg class="trail" viewBox="0 0 400 210">
        <path d="M-20 170C110 250 361 15 435 55" />
        <path d="M-10 182C140 227 290 50 420 42" />
        <path class="spark" d="M-20 170C110 250 361 15 435 55" />
      </svg>
      <div v-for="layer in 3" :key="layer" class="lights">
        <i v-for="n in 10" :key="n" class="light" :style="pointStyle((layer - 1) * 10 + n)" />
      </div>
      <div v-for="season in playing ? seasons : []" :key="season.from" class="season">
        <template v-if="season.messages">
          <div class="line season-name">
            <b>{{ t('browser.report.seasons.' + season.name) }}</b>
            <span>{{ season.range }}</span>
          </div>
          <div class="line messages">{{ season.messages }}</div>
          <div v-if="season.details.length" class="line details">
            <span v-for="detail in season.details" :key="detail">{{ detail }}</span>
          </div>
          <div v-if="season.peak" class="line peak">{{ season.peak }}</div>
        </template>
      </div>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.calendar {
  --trail-cycle: 2.1s var(--month-delay, 0s) infinite;
  position: absolute;
  inset: calc(-1 * var(--top)) 0 0;
  overflow: hidden;
  color: var(--last-season);
  background:
    radial-gradient(ellipse 68% 45% at 50% 49%, color-mix(in srgb, var(--base) 90%, transparent), transparent),
    radial-gradient(ellipse 70% 50% at 27% 34%, color-mix(in srgb, currentColor 32%, transparent), transparent),
    radial-gradient(ellipse 70% 44% at 78% 63%, color-mix(in srgb, currentColor 24%, transparent), transparent);
}
.calendar.playing {
  opacity: 0;
}
.composition {
  pointer-events: none;
  position: absolute;
  inset: 0;
  margin: auto;
  width: min(100%, 530px);
  height: min(100%, calc(208 * var(--u)));
}
.dates {
  position: absolute;
  top: 33%;
  width: 100%;
  height: calc(60 * var(--u));
  translate: 0 -50%;
  overflow: clip;
  mask-image: linear-gradient(transparent, black 21%, black 77%, transparent);
}
.strip,
.month {
  height: 100%;
}
.month {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  font:
    700 calc(59 * var(--u))/1 'Avenir Next',
    system-ui,
    sans-serif;
  letter-spacing: -0.09em;
  white-space: nowrap;
}
.month strong {
  font-weight: inherit;
  padding-right: 0.1em;
  background: linear-gradient(143deg, currentColor 14%, transparent 90%);
  background-clip: text;
  color: inherit;
  -webkit-text-fill-color: transparent;
  opacity: 0.52;
}
.month small {
  font:
    650 0.107em/1 system-ui,
    sans-serif;
  letter-spacing: 0.03em;
  margin: 1.9em 0 0 -0.3em;
  opacity: 0.82;
  text-transform: uppercase;
}
.season {
  position: absolute;
  left: 50%;
  top: 48%;
  translate: -50% 0;
  width: 96%;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 14px var(--base);
}
.line {
  opacity: 0;
  color: var(--ink);
}
.season-name {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: calc(2.8 * var(--u));
  line-height: 1.35;
  color: color-mix(in srgb, var(--ink) 50%, currentColor);
}
.season-name b {
  font: 650 max(17px, 5.4 * var(--u))/1.25 var(--serif);
  letter-spacing: 0.1em;
}
.season-name span {
  font-size: max(12px, 3.6 * var(--u));
  border-left: 1px solid color-mix(in srgb, currentColor 32%, transparent);
  padding-left: calc(2.8 * var(--u));
}
.messages {
  font: 680 max(22px, 7.7 * var(--u))/1.35 var(--serif);
  margin-block: calc(2.2 * var(--u)) calc(2.5 * var(--u));
  text-wrap: balance;
}
.details,
.peak {
  font-size: max(14px, 4.1 * var(--u));
  line-height: 1.8;
}
.details span {
  white-space: nowrap;
}
.details span + span::before {
  content: ' · ';
  margin-inline: 0.2em;
}
.peak {
  color: color-mix(in srgb, var(--ink) 72%, var(--muted));
  font-size: max(13px, 3.7 * var(--u));
}
.flare {
  position: absolute;
  width: 100%;
  aspect-ratio: 1;
  left: 0;
  top: 50%;
  translate: 0 -50%;
  opacity: 0;
  background: radial-gradient(
    closest-side,
    light-dark(white, color-mix(in srgb, currentColor 60%, transparent)),
    color-mix(in srgb, currentColor 36%, transparent) 55%,
    transparent
  );
}
.trail {
  position: absolute;
  width: 100%;
  left: 0;
  top: 71%;
  translate: 0 -50%;
  fill: none;
  stroke: light-dark(#fff, currentColor);
  stroke-width: 1;
  opacity: 0.96;
  mask-image: linear-gradient(90deg, transparent, black 14%, black 86%, transparent);
}
.calendar:not(.playing) .trail {
  transform: translateY(-24%);
}
.trail path:nth-child(2) {
  stroke-width: 0.7;
  opacity: 0.65;
}
.spark {
  stroke: white;
  stroke-width: 4;
  stroke-linecap: round;
  stroke-dasharray: 0.1 539.9;
  filter: drop-shadow(0 0 2px white) drop-shadow(0 0 5px currentColor);
  animation: travel linear var(--trail-cycle);
  animation-play-state: var(--drift-state, running);
}
@keyframes travel {
  to {
    stroke-dashoffset: -540;
  }
}
.lights {
  opacity: 0.28;
}
.light {
  position: absolute;
  width: calc(1.2 * var(--u));
  aspect-ratio: 1;
  border-radius: 50%;
  background: white;
  box-shadow:
    0 0 8px 2px white,
    0 0 16px currentColor;
  animation: glimmer 3.6s ease-in-out infinite alternate;
  animation-play-state: var(--drift-state, running);
}
.light:nth-of-type(3n) {
  width: calc(3.8 * var(--u));
  border-radius: 0;
  clip-path: polygon(50% 0, 58% 40%, 100% 50%, 58% 60%, 50% 100%, 42% 60%, 0 50%, 42% 40%);
  filter: drop-shadow(0 0 5px #b6b6ffcc);
}
@media (prefers-reduced-motion: reduce) {
  .spark,
  .light {
    animation: none;
  }
}
@keyframes glimmer {
  from {
    transform: translateY(10px) scale(0.5);
    opacity: 0.3;
  }
  to {
    transform: translateY(-18px) scale(1);
    opacity: 1;
  }
}
</style>
