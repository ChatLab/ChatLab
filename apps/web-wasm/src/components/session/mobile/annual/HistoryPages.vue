<script setup lang="ts">
import dayjs from 'dayjs'
import { useI18n } from 'vue-i18n'
import type { AnnualReport } from '../useAnnualReport'
import Excerpt from './Excerpt.vue'
import FoldedCalendar from './FoldedCalendar.vue'
import YearOrbits from './YearOrbits.vue'

const props = defineProps<{
  report: AnnualReport
  history: NonNullable<AnnualReport['history']>
  scene: string
  sessionId: string
  rightSpeakerId?: string
  thousandDay: string
}>()
const { report, history } = props
const { year, language } = report
const { reply, terms } = history
const { t, tm, rt } = useI18n()
const format = (n: number) => n.toLocaleString(language)
const stamp = (iso: string) =>
  dayjs(iso).toDate().toLocaleDateString(language, { year: 'numeric', month: 'long', day: 'numeric' })
const lastTerm = terms?.reduce((last, date, i) => (date > terms[last] ? i : last), 0) ?? 0
const termNames = terms ? (tm('browser.report.history.termNames') as string[]).map((name) => rt(name)) : []
</script>

<template>
  <FoldedCalendar
    v-if="(scene === 'almanac' || scene === 'almanacA') && !terms"
    :history="history"
    :year="year"
    :language="language"
    :rise="scene === 'almanacA'"
  />
  <YearOrbits v-else-if="scene === 'history'" :report="report" :history="history" :thousand-day="thousandDay" />
  <div v-else class="retrospect">
    <template v-if="reply">
      <header>
        <div class="chapter-label">{{ year }} · {{ t('browser.report.history.reply') }}</div>
        <h2 class="chapter-title">
          <i18n-t keypath="browser.report.history.distance" scope="global" :plural="reply.days">
            <template #count>
              <strong>{{ format(reply.days) }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic">
        <Excerpt
          :disabled="!reply.messageIds"
          :session-id="sessionId"
          :right-speaker-id="rightSpeakerId"
          :range="{ startTs: reply.original.ts, endTs: reply.reply.ts, messageIds: reply.messageIds }"
        >
          <div class="connection">
            <div v-for="(item, i) in [reply.reply, reply.original]" :key="item.ts">
              <span>{{ t(i ? 'browser.report.history.original' : 'browser.report.history.answer') }}</span>
              <b class="truncate" :title="item.name">{{ item.name }}</b>
              <time>{{ dayjs.unix(item.ts).format('YYYY.MM.DD · HH:mm') }}</time>
            </div>
          </div>
        </Excerpt>
      </div>
    </template>

    <template v-else-if="terms">
      <header>
        <div class="chapter-label">{{ stamp(terms[lastTerm]) }} · {{ t('browser.report.history.terms') }}</div>
        <h2 class="chapter-title">
          <i18n-t keypath="browser.report.history.lastTerm" scope="global">
            <template #term>
              <strong>{{ termNames[lastTerm] }}</strong>
            </template>
          </i18n-t>
        </h2>
      </header>
      <div class="graphic terms">
        <div v-for="(date, i) in terms" :key="date" :class="{ final: i === lastTerm }">
          <b>{{ termNames[i] }}</b>
          <time>{{ date.slice(0, 4) }}</time>
        </div>
      </div>
      <p class="chapter-detail">{{ t('browser.report.history.termNote') }}</p>
    </template>
  </div>
</template>

<style scoped>
.retrospect {
  width: var(--measure);
  height: 100%;
  display: flex;
  flex-direction: column;
  padding-block: 4.4cqh 2.4cqh;
  text-align: left;
  font-size: var(--note);
  line-height: 1.42;
  font-variant-numeric: tabular-nums;
}
.chapter-label {
  font-weight: 650;
  color: var(--accent);
  margin-bottom: 0.6em;
}
h2 {
  font-size: var(--headline);
  line-height: 1.32;
  letter-spacing: -0.035em;
  font-weight: 750;
  white-space: pre-line;
  text-wrap: balance;
}
strong {
  color: var(--accent);
  font:
    820 var(--figure)/1.1 system-ui,
    sans-serif;
  letter-spacing: -0.05em;
}
.chapter-detail {
  color: var(--muted);
  text-wrap: pretty;
}
.graphic {
  margin: auto 0;
  padding: 2.4cqh 0;
  min-width: 0;
}
.connection {
  --distance: min(12cqh, 120px);
  display: grid;
  position: relative;
  gap: var(--distance);
  margin-block: 2cqh 5cqh;
}
.connection::before {
  content: '';
  position: absolute;
  inset-block: calc(25% - var(--distance) / 4);
  left: 0.65em;
  width: 1.8em;
  border: 2px solid;
  border-color: #e63919 transparent #5140cb #ac607e;
  border-radius: 1.25em 0 0 1.25em;
  transform-origin: top;
}
.connection > div {
  position: relative;
  padding-inline-start: 3.4em;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  color: #ae3419;
}
.connection > div::before {
  content: '';
  width: 1em;
  height: 1em;
  background: var(--red);
  border-radius: 50% 50% 50% 2px;
  position: absolute;
  left: 1.95em;
  top: calc(50% - 0.5em);
}
.connection > div:last-child {
  color: #4738ba;
}
.connection > div:last-child::before {
  background: currentColor;
  rotate: 90deg;
}
.connection span {
  font-weight: 650;
}
.connection b {
  font-size: 1.24em;
  color: #201e23;
}
.connection time {
  font-size: clamp(17px, 5.3 * var(--u), 27px);
  letter-spacing: -0.03em;
  font-weight: 720;
  white-space: nowrap;
}
.terms {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  align-items: center;
  gap: min(1.7cqh, 1em) 0.35em;
  text-align: center;
  line-height: 1.18;
}
.terms > div {
  display: grid;
  gap: 0.18em;
}
.terms b {
  text-wrap: balance;
}
.terms time {
  font-size: 0.86em;
  color: var(--muted);
}
.terms .final {
  color: var(--accent);
  border-bottom: 2px solid;
}
.retrospect:has(.terms) strong {
  font-size: 1.45em;
}
@container (height < 695px) {
  .retrospect {
    padding-block: 1.6cqh 1cqh;
  }
  .graphic:not(.columns) {
    padding-block: 1cqh;
  }
  .terms {
    gap: 0.5em 0.3em;
  }
  .connection {
    margin-block: 0;
  }
}
@container (width >= 520px) and (height < 540px) {
  .retrospect {
    display: grid;
    width: 100%;
    grid-template-columns: 43% 52%;
    column-gap: 5%;
    align-content: safe center;
    row-gap: 3cqh;
    padding: 0;
  }
  .graphic {
    grid-area: 1/2/3/3;
    align-self: center;
  }
  .connection {
    --distance: 6cqh;
  }
  .retrospect:has(.terms) {
    grid-template-columns: 36% 60%;
    column-gap: 4%;
  }
  .retrospect:has(.terms) strong {
    font-size: 1.2em;
  }
  .terms {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    font-size: 12px;
    gap: 1.4cqh 0.2em;
  }
  .terms > div {
    gap: 0;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .graphic {
    animation: appear 0.52s 0.6s ease-out backwards;
  }
  .connection::before {
    animation: grow 0.6s 0.88s ease-out backwards;
  }
  .connection > div:last-child {
    animation: appear 0.46s 1.25s ease-out backwards;
  }
  @keyframes grow {
    from {
      transform: scaleY(0);
    }
  }
  @keyframes appear {
    from {
      opacity: 0;
      translate: 0 9px;
    }
  }
}
</style>
