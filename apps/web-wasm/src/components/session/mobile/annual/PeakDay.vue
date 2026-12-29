<script setup lang="ts">
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
import Excerpt from './Excerpt.vue'

const { report } = defineProps<{ report: AnnualReport; sessionId: string; rightSpeakerId?: string }>()
const { t } = useI18n()
const { language, peakDay: day, peakDays, pair } = report
const date = dayjs(day.date)
const fmt = (n: number) => n.toLocaleString(language)
const stats = [
  day.characterCount &&
    t('browser.report.expression.characters', { count: fmt(day.characterCount) }, day.characterCount),
  day.imageCount && t('browser.report.seasonPictures', { count: fmt(day.imageCount) }, day.imageCount),
]
  .filter(Boolean)
  .join(' · ')
const topics = report.peakTopics.map(({ word, ts, count }) => {
  const time = dayjs.unix(ts)
  const hour = time.hour()
  return {
    word,
    count,
    at: time.format('HH:mm'),
    angle: hour * 15 + time.minute() / 4,
    span: hour < 12 ? '00–12' : hour < 18 ? '12–18' : '18–24',
  }
})
const speakers = pair.length
  ? pair.map((person) => ({
      name: person.name,
      platformId: person.platformId,
      messageCount: report.speakers.find((s) => s.platformId === person.platformId)?.messageCount ?? 0,
    }))
  : report.speakers
const share = speakers[0].messageCount / day.messageCount
const percent = Math.round(share * 1000)
</script>
<template>
  <div class="daybreak" :class="{ english: language === 'en-US' }">
    <header>
      <p>
        {{ report.year }} · {{ t('browser.report.peakTitle') }}
        <small v-if="peakDays.length > 1">{{ t('browser.report.tiedDays', { days: peakDays.length }) }}</small>
      </p>
      <h2>
        <span class="sr-only">{{ date.format('MM.DD') }}</span>
        <svg
          v-for="part in ['MM', 'DD']"
          :key="part"
          viewBox="0 0 160 125"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <text x="80" text-anchor="middle" y="122" font-size="180" textLength="158" lengthAdjust="spacingAndGlyphs">
            {{ date.format(part) }}
          </text>
        </svg>
        <i class="date-stop" aria-hidden="true" />
      </h2>
      <i18n-t keypath="browser.sessions.messages" scope="global" tag="p" class="total" :plural="day.messageCount">
        <template #count>
          <strong>{{ fmt(day.messageCount) }}</strong>
        </template>
      </i18n-t>
      <p v-if="stats" class="stats">{{ stats }}</p>
    </header>
    <Excerpt
      paper
      :session-id="sessionId"
      :right-speaker-id="rightSpeakerId"
      :range="{ startTs: date.unix(), endTs: date.endOf('day').unix() }"
    >
      <div class="sky">
        <div class="sun">
          <svg viewBox="0 0 300 300" aria-hidden="true">
            <g transform="translate(150 150)">
              <circle
                class="corona"
                fill="none"
                stroke="#ffffeb"
                r="140"
                pathLength="1"
                stroke-dasharray="1"
                transform="rotate(-90)"
              />
              <template v-if="topics.length">
                <g class="ticks" stroke="#fffdf1" stroke-width="1">
                  <line
                    v-for="n in 96"
                    :key="n"
                    y1="-136"
                    :y2="n % 4 ? -132 : -127"
                    :transform="'rotate(' + n * 3.75 + ')'"
                  />
                </g>
                <text
                  v-for="(h, i) in ['00', '06', '12', '18']"
                  :key="h"
                  text-anchor="middle"
                  fill="#932503"
                  font-size="13"
                  font-style="italic"
                  :x="[0, 116, 0, -116][i]"
                  :y="[-110, 4, 119, 4][i]"
                >
                  {{ h }}
                </text>
                <g v-for="(entry, i) in topics" :key="entry.word" :transform="'rotate(' + entry.angle + ')'">
                  <circle
                    class="first"
                    cy="-140"
                    r="5.5"
                    fill="#dd3903"
                    stroke="#fffeca"
                    stroke-width="1.5"
                    :style="{ '--i': i }"
                  />
                </g>
              </template>
              <g v-else transform="rotate(-90)" fill="none" stroke-width="10">
                <circle r="130" stroke="#a63f63" />
                <circle class="corona" r="130" pathLength="1" :stroke-dasharray="share + ' 1'" stroke="#f47510" />
              </g>
            </g>
          </svg>
          <div v-if="topics.length" class="moments" :class="{ multiple: topics.length > 1 }">
            <p v-for="(entry, i) in topics" :key="entry.word" :style="{ '--i': i }">
              <time>{{ entry.at }}</time>
              <b
                class="truncate"
                :title="entry.word"
                :style="{ '--length': Math.max(2, Array.from(entry.word).length) }"
              >
                {{ entry.word }}
              </b>
              <span>{{ t('browser.report.highlights.mentions', { count: fmt(entry.count) }, entry.count) }}</span>
            </p>
            <small>
              <span>
                {{ topics.map((entry) => t('browser.report.highlights.clockRange', { span: entry.span })).join(' · ') }}
              </span>
              {{
                t(topics.length > 1 ? 'browser.report.highlights.periods' : 'browser.report.highlights.firstInPeriod')
              }}
            </small>
          </div>
          <div v-else class="moments parts">
            <p>{{ t('browser.report.highlights.dayShares') }}</p>
            <strong>
              {{ percent / 10 }}%
              <template v-if="speakers.length > 1">· {{ (1000 - percent) / 10 }}%</template>
            </strong>
          </div>
        </div>
      </div>
      <div class="people">
        <p v-for="s in speakers" :key="s.platformId">
          <b class="truncate" :title="s.name">{{ s.name }}</b>
          <strong>{{ fmt(s.messageCount) }}</strong>
          {{ t('browser.report.highlights.unit', s.messageCount) }}
        </p>
      </div>
    </Excerpt>
  </div>
</template>
<style scoped>
.daybreak {
  width: var(--measure);
  height: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto auto;
  text-align: center;
  font-family: var(--serif);
  font-weight: 600;
  color: #6a1208;
  line-height: 1.18;
  --digits: 'Times New Roman', serif;
}
header > p:first-child {
  color: #0b1634;
  font-size: clamp(16px, 5.7 * var(--u), 27px);
}
header small {
  display: block;
  font: 500 var(--note)/1.3 system-ui;
  margin-top: 0.25em;
}
h2 {
  height: min(17cqh, 38cqw, 184px);
  position: relative;
  display: flex;
  justify-content: space-between;
  margin: 0.8cqh 0 1.1cqh;
}
h2 svg {
  width: 46%;
  height: 100%;
  font-family: var(--digits);
  font-weight: bold;
  fill: #071738;
  mask-image: linear-gradient(black 38%, #000c 63%, transparent);
}
.date-stop {
  position: absolute;
  bottom: 6%;
  left: 50%;
  translate: -50% 0;
  width: min(6cqw, 3cqh, 28px);
  aspect-ratio: 1;
  border-radius: 50%;
  background: linear-gradient(#f3370d, #ffbd3b);
  box-shadow:
    0 0 2px 1px #fff,
    0 0 15px 5px #fffbc1,
    0 0 27px 14px #fff4b596;
}
.total {
  font-size: clamp(22px, 7.5 * var(--u), 35px);
  line-height: 1;
}
strong,
time,
.moments span {
  font-family: var(--digits), var(--serif);
  font-style: italic;
  font-weight: bold;
}
.total strong {
  font-size: 2em;
  vertical-align: -0.09em;
  letter-spacing: -0.04em;
}
.stats {
  color: #45150e;
  font-size: var(--note);
  margin: 0.32em auto;
}
.sky {
  display: grid;
  place-items: center;
  container-type: size;
}
.sun {
  position: relative;
  isolation: isolate;
  width: min(104cqw, 100cqh);
  aspect-ratio: 1;
  container-type: size;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: radial-gradient(circle, #fff2bc6e 20%, #ff9e454d 52%, #fff6a699 65%, transparent 70%);
}
.sun::before {
  content: '';
  position: absolute;
  inset: 3.4%;
  box-shadow:
    0 0 14px 1px #fffcac,
    inset 0 0 17px #fffec1;
  border-radius: 50%;
  background: conic-gradient(from 15deg, #feaf6000 3%, #fff9 17%, #ffc70000 22% 58%, #fff8 62%, transparent 68%);
  z-index: -1;
}
.sun svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: -1;
  font-family: var(--digits);
}
.corona {
  filter: drop-shadow(0 0 2px #fff);
}
.first {
  transform-origin: center;
  transform-box: fill-box;
  filter: drop-shadow(0 0 4px #ff8b00);
}
.moments {
  width: 68%;
  line-height: 1.08;
  font-size: max(14px, 8cqw);
}
.moments time {
  font-size: 1.4em;
}
.moments b {
  display: block;
  line-height: 1.25;
  font-size: min(20cqw, 64cqw / var(--length));
  font-style: italic;
  padding-inline: 0.1em;
}
.moments small {
  display: block;
  color: #551602;
  margin: 0.5em auto 0;
  font: 500 clamp(11px, 4cqw, 16px)/1.3 system-ui;
  text-wrap: balance;
}
.moments small span {
  display: block;
  text-wrap: nowrap;
  font-style: normal;
  letter-spacing: 0.03em;
}
.moments p > span {
  font-size: 1.1em;
}
.multiple {
  width: 68%;
  font-size: clamp(12px, 5.4cqw, 22px);
}
.multiple p {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.2em;
}
.multiple b {
  font-size: 1.23em;
}
.multiple time,
.multiple p > span {
  font-size: 1em;
}
.multiple p + p {
  margin-top: 0.5em;
}
.english .moments p > span {
  font-size: 0.9em;
}
.english .multiple p > span {
  max-width: 5em;
}
.parts p {
  font-size: max(13px, 5.6cqw);
}
.parts strong {
  display: block;
  white-space: nowrap;
  font-size: min(1.24em, 10.2cqw);
  margin-top: 0.2em;
  letter-spacing: -0.05em;
}
.people {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4%;
  font-size: max(15px, var(--note));
  margin: 1cqh 0;
}
.people p {
  flex: 1;
  min-width: 0;
  text-align: left;
  line-height: 1;
}
.people p + p {
  text-align: right;
}
.people p:only-child {
  text-align: center;
}
.people b {
  display: block;
  line-height: 1.25;
  font-size: 1.25em;
}
.people strong {
  font-size: 2.8em;
  letter-spacing: -0.05em;
}
.english .people strong {
  font-size: 1.8em;
}
.daybreak :deep(.excerpts) {
  grid-row: 2/4;
  align-self: center;
}
.daybreak :deep(button[aria-expanded]) {
  margin: 0 auto;
  font-weight: 600;
  font-family: inherit;
  font-size: var(--note);
  color: #551602;
}
@container (height<690px) {
  h2 {
    height: 14cqh;
    margin-block: 0.5cqh;
  }
  .people {
    margin: 0.3cqh 0;
    font-size: 13px;
  }
  .people strong {
    font-size: 2.3em;
  }
  .people b {
    font-size: 1.12em;
  }
  .total {
    font-size: 20px;
  }
  .stats {
    margin: 0.1em auto;
  }
  .daybreak :deep(.excerpts > div) {
    margin-block: 0.35em;
  }
}
@container (width>=520px) and (height <590px) {
  .daybreak {
    width: 100%;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: minmax(0, 1fr) auto auto;
  }
  header {
    align-self: center;
  }
  h2 {
    height: min(16cqh, 18cqw);
    margin: 1cqh 0;
  }
  .people strong {
    font-size: 1.6em;
  }
  .total {
    font-size: 16px;
  }
  .daybreak :deep(button[aria-expanded]) {
    min-height: 36px;
    padding-block: 0;
  }
  .sky {
    grid-row: 1/4;
    grid-column: 2;
  }
  .daybreak :deep(.excerpts) {
    grid-column: 2;
    grid-row: 1/4;
  }
  .people {
    grid-column: 1;
  }
  .daybreak :deep(button[aria-expanded]) {
    grid-column: 1;
  }
  .daybreak :deep(.excerpts b) {
    -webkit-line-clamp: 1;
  }
}
@media (prefers-reduced-motion: no-preference) {
  h2 svg {
    animation: rise 0.95s 0.24s cubic-bezier(0.21, 0.65, 0.25, 1) backwards;
  }
  .total,
  .stats {
    animation: rise 0.66s 0.55s ease-out backwards;
  }
  .sun::before {
    animation: glint 1.5s 0.5s ease-out backwards;
  }
  .corona {
    animation: draw 1.15s 0.54s ease-out backwards;
  }
  .ticks {
    animation: tick 0.94s 0.67s ease-out backwards;
    transform-origin: 0 0;
  }
  .first {
    animation: mark 0.53s calc(1.12s + var(--i) * 0.16s) ease-out backwards;
  }
  .moments p,
  .moments small,
  .people {
    animation: rise 0.61s calc(1.06s + var(--i, 2) * 0.16s) ease-out backwards;
  }
  @keyframes rise {
    from {
      opacity: 0;
      translate: 0 14px;
    }
  }
  @keyframes mark {
    from {
      opacity: 0;
      transform: scale(0.5);
    }
    50% {
      opacity: 1;
      transform: scale(1.6);
    }
  }
  @keyframes draw {
    from {
      stroke-dashoffset: 1;
      opacity: 0;
    }
  }
  @keyframes tick {
    from {
      opacity: 0;
      transform: rotate(-28deg);
    }
  }
  @keyframes glint {
    from {
      opacity: 0;
      transform: scale(0.7) rotate(-104deg);
    }
  }
}
</style>
